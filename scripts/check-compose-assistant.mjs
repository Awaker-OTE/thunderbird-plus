import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const addon = resolve(workspace, "thunderbird-interaction-enhancer");

// 1. Manifest & Experiment API schema checks
const manifest = JSON.parse(readFileSync(resolve(addon, "manifest.json"), "utf8"));
assert.ok(manifest.permissions.includes("compose"), "manifest must declare compose permission");
assert.deepEqual(
  manifest.background?.scripts,
  ["compose/compose-core.js", "background.js"],
  "background must load compose-core.js before background.js"
);
assert.equal(
  manifest.experiment_apis?.composeAssistant?.schema,
  "compose/compose-schema.json",
  "composeAssistant experiment API schema must be registered"
);
assert.equal(
  manifest.experiment_apis?.composeAssistant?.parent?.script,
  "compose/compose-implementation.js",
  "composeAssistant experiment API script must be registered"
);

const schema = JSON.parse(readFileSync(resolve(addon, "compose/compose-schema.json"), "utf8"));
assert.equal(schema[0]?.namespace, "composeAssistant");
const fnNames = (schema[0]?.functions || []).map(fn => fn.name);
for (const name of ["init", "openSidebar", "closeSidebar", "getEditorState", "applyTextToEditor"]) {
  assert.ok(fnNames.includes(name), `compose-schema.json missing function ${name}`);
}
const eventNames = (schema[0]?.events || []).map(ev => ev.name);
for (const name of ["onSidebarCommand", "onSelectionChanged"]) {
  assert.ok(eventNames.includes(name), `compose-schema.json missing event ${name}`);
}

// 2. Syntax validation for all modified & added JS scripts
for (const rel of [
  "compose/compose-core.js",
  "compose/compose-implementation.js",
  "compose/assistant.js",
  "background.js",
  "options/options.js",
  "implementation.js"
]) {
  const filePath = resolve(addon, rel);
  assert.ok(existsSync(filePath), `missing file: ${rel}`);
  const check = spawnSync("node", ["--check", filePath], { encoding: "utf8" });
  assert.equal(check.status, 0, `${rel} syntax error: ${check.stderr}`);
}

// 3. Load compose-core.js and thoroughly test pure logic contracts
const core = require(resolve(addon, "compose/compose-core.js"));
assert.ok(core, "ComposeCore must export module");

// 3a. resolveComposeModel
{
  const googleRes = core.resolveComposeModel({ provider: "google", apiUrl: "https://x" });
  assert.equal(googleRes.ok, false);
  assert.equal(googleRes.code, "UNSUPPORTED_PROVIDER");

  const libreRes = core.resolveComposeModel({ provider: "libretranslate", apiUrl: "https://x" });
  assert.equal(libreRes.ok, false);
  assert.equal(libreRes.code, "UNSUPPORTED_PROVIDER");

  const noKey = core.resolveComposeModel({
    provider: "volcano",
    apiUrl: "https://ark.cn-beijing.volces.com/api/v3",
    apiKey: "",
    model: "doubao-seed-translation-250915"
  });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.code, "MISSING_API_KEY");

  const volcanoFallback = core.resolveComposeModel({
    provider: "volcano",
    apiUrl: "https://ark.cn-beijing.volces.com/api/v3",
    apiKey: "test-key",
    model: "doubao-seed-translation-250915"
  });
  assert.equal(volcanoFallback.ok, true);
  assert.equal(volcanoFallback.source, "fallback");
  assert.equal(volcanoFallback.fallbackFrom, "doubao-seed-translation-250915");
  assert.equal(volcanoFallback.model, core.DEFAULT_COMPOSE_MODELS.volcano);

  const composePriority = core.resolveComposeModel({
    provider: "volcano",
    apiUrl: "https://ark.cn-beijing.volces.com/api/v3",
    apiKey: "test-key",
    model: "doubao-seed-translation-250915",
    composeModel: "deepseek-v3.2"
  });
  assert.equal(composePriority.ok, true);
  assert.equal(composePriority.source, "composeModel");
  assert.equal(composePriority.model, "deepseek-v3-2-251201");

  const overridePriority = core.resolveComposeModel(
    {
      provider: "aliyun",
      apiUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      apiKey: "sk-test",
      model: "qwen-plus",
      composeModel: "qwen-turbo"
    },
    "qwen-max"
  );
  assert.equal(overridePriority.ok, true);
  assert.equal(overridePriority.source, "override");
  assert.equal(overridePriority.model, "qwen-max");

  const customMissingUrl = core.resolveComposeModel({ provider: "custom", apiUrl: "", model: "gpt-4o" });
  assert.equal(customMissingUrl.ok, false);
  assert.equal(customMissingUrl.code, "MISSING_API_URL");
}

// 3b. parseAssistantReply
{
  const full = core.parseAssistantReply(
    "已为您补全确认内容。\n<mail-subject>Re: Account deletion</mail-subject>\n<mail-body>\nHi Team,\n\nPlease delete my account.\n</mail-body>",
    { isStreaming: false, mode: "draft" }
  );
  assert.equal(full.hasDraft, true);
  assert.equal(full.subject, "Re: Account deletion");
  assert.equal(full.draftBody, "Hi Team,\n\nPlease delete my account.");
  assert.equal(full.commentary, "已为您补全确认内容。");

  const streaming = core.parseAssistantReply(
    "说明如下\n<mail-body>Hello, please proceed",
    { isStreaming: true, mode: "draft" }
  );
  assert.equal(streaming.hasDraft, true);
  assert.equal(streaming.bodyStreaming, true);
  assert.equal(streaming.draftBody, "Hello, please proceed");
  assert.equal(streaming.commentary, "说明如下");

  const discuss = core.parseAssistantReply(
    "这封邮件提醒永久删除不可恢复，建议先备份重要数据。",
    { isStreaming: false, mode: "discuss" }
  );
  assert.equal(discuss.hasDraft, false);
  assert.equal(discuss.draftBody, "");
  assert.match(discuss.commentary, /不可恢复/);

  const fallbackPolish = core.parseAssistantReply(
    "Here is a polished sentence.",
    { isStreaming: false, mode: "polish" }
  );
  assert.equal(fallbackPolish.hasDraft, true);
  assert.equal(fallbackPolish.draftBody, "Here is a polished sentence.");
}

// 3c. plainTextToComposeHtml (XSS safety & paragraphs)
{
  const html = core.plainTextToComposeHtml('Hi <script>alert("x")</script>,\nLine 2\n\nBest & regards');
  assert.ok(!html.includes("<script>"), "must escape raw HTML tags");
  assert.equal(
    html,
    "<p>Hi &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;,<br>Line 2</p><p>Best &amp; regards</p>"
  );
}

// 3d. splitDraftAndTrailing & mergeDraftWithTrailing
{
  const zhReply = "好的，我确认永久注销。\n\n在 2026/12/26 17:31, Example Support 写道:\n> Hi, please confirm.";
  const splitZh = core.splitDraftAndTrailing(zhReply);
  assert.equal(splitZh.draft, "好的，我确认永久注销。");
  assert.ok(splitZh.trailing.startsWith("在 2026/12/26 17:31, Example Support 写道:"));

  const mergedZh = core.mergeDraftWithTrailing("Confirmed, please delete.", splitZh.trailing);
  assert.equal(
    mergedZh,
    "Confirmed, please delete.\n\n在 2026/12/26 17:31, Example Support 写道:\n> Hi, please confirm."
  );

  const enSig = "Draft line\n\n-- \nAlex Smith\n\nOn Dec 26, 2026, Alice wrote:\n> Hello";
  const splitSig = core.splitDraftAndTrailing(enSig);
  assert.equal(splitSig.draft, "Draft line");
  assert.ok(splitSig.trailing.startsWith("-- \nAlex Smith"));
}

// 3e. computeTextDiff
{
  const diff = core.computeTextDiff("Please delete account now.", "Please permanently delete my account.");
  assert.ok(diff.some(s => s.type === "insert" && s.text.includes("permanently")));
  assert.ok(diff.some(s => s.type === "delete" && s.text.includes("now")));

  // Large text safety fallback (must finish fast without OOM)
  const bigA = "line A content\n".repeat(400);
  const bigB = "line B content\n".repeat(400);
  const bigDiff = core.computeTextDiff(bigA, bigB);
  assert.ok(bigDiff.length > 0);
}

// 3f. buildComposeMessages
{
  const msgs = core.buildComposeMessages({
    mode: "draft",
    language: "en",
    tone: "tactful",
    length: "short",
    context: {
      compose: { type: "reply", subject: "Re: Deletion", to: "support@example.com" },
      includeOriginal: true,
      originalMessage: { author: "Support", text: "Please reply to confirm." },
      includeThread: true,
      threadMessages: [{ author: "User", date: "2026-12-25", text: "Delete my account." }],
      selectedNotes: [{ title: "账号记录", bodyText: "确认无需退款，保留邮箱回执。" }],
      draftText: "Hi,"
    },
    history: [{ role: "user", content: "先帮我分析下" }, { role: "assistant", content: "无风险" }],
    userInstruction: "确认永久删除并询问预计完成时间"
  });
  assert.equal(msgs[0].role, "system");
  assert.match(msgs[0].content, /<mail-body>/);
  assert.equal(msgs[1].role, "user");
  assert.match(msgs[1].content, /【待回复的原邮件】/);
  assert.match(msgs[1].content, /【同主题历史往来】/);
  assert.match(msgs[1].content, /【用户勾选参考的备忘录要点】/);
  assert.equal(msgs[msgs.length - 1].content, "确认永久删除并询问预计完成时间");
}

// 3g. Stream parsers & subject normalization
{
  assert.deepEqual(
    core.parseOpenAISseLine('data: {"choices":[{"delta":{"content":"Hi"}}]}'),
    { done: false, delta: "Hi" }
  );
  assert.deepEqual(core.parseOpenAISseLine("data: [DONE]"), { done: true, delta: "" });
  assert.equal(core.parseOpenAISseLine(": keep-alive"), null);
  assert.deepEqual(
    core.parseOllamaStreamLine('{"message":{"content":"你好"},"done":false}'),
    { done: false, delta: "你好" }
  );
  assert.deepEqual(
    core.parseOllamaStreamLine('{"message":{"content":""},"done":true}'),
    { done: true, delta: "" }
  );
  assert.equal(
    core.normalizeThreadSubject("Re: 回复：Fwd: [External] Your Example account deletion"),
    "your example account deletion"
  );
}

// 4. UI / CSS / Options & regression guards
const assistantHtml = readFileSync(resolve(addon, "compose/assistant.html"), "utf8");
for (const id of [
  "model-select",
  "new-chat-btn",
  "close-sidebar-btn",
  "toggle-original-btn",
  "toggle-thread-btn",
  "notes-picker-btn",
  "notes-drawer",
  "selection-pill-btn",
  "chat-feed",
  "prompt-input",
  "send-btn",
  "stop-btn"
]) {
  assert.ok(assistantHtml.includes(`id="${id}"`), `assistant.html missing #${id}`);
}
assert.ok(!assistantHtml.includes('id="chat-feed" class="chat-feed" aria-live="polite"'), "chat-feed must not spam aria-live on streaming");

const assistantCss = readFileSync(resolve(addon, "compose/assistant.css"), "utf8");
assert.match(assistantCss, /@media\s*\(prefers-color-scheme:\s*dark\)/, "assistant.css must support dark mode");
assert.match(assistantCss, /:focus-visible/, "assistant.css must preserve visible keyboard focus");

const optionsHtml = readFileSync(resolve(addon, "options/options.html"), "utf8");
assert.ok(optionsHtml.includes('id="composeModel"'), "options.html must expose composeModel selector");
assert.ok(optionsHtml.includes("../compose/compose-core.js"), "options.html must load shared compose-core.js");

// Regression locks for deep-review findings
const bgSource = readFileSync(resolve(addon, "background.js"), "utf8");
assert.equal(
  (bgSource.match(/composeAssistant\?\.onSidebarCommand/g) || []).length,
  1,
  "onSidebarCommand must be registered exactly once"
);
assert.equal(
  (bgSource.match(/composeAssistant\?\.onSelectionChanged/g) || []).length,
  1,
  "onSelectionChanged must be registered exactly once"
);
assert.match(bgSource, /streamFinished\s*=\s*true/, "SSE/Ollama done must exit outer read loop");
assert.match(bgSource, /composeSidebarPorts\.get\(portKey\)\?\.port\s*===\s*port/, "disconnect must not delete newer port");
assert.match(bgSource, /pageCount\s*>=\s*3/, "thread pagination must abort before fetching extra page");

const implSource = readFileSync(resolve(addon, "compose/compose-implementation.js"), "utf8");
assert.match(implSource, /resolveTopLevelTrailingAnchor/, "native editor replacement must guard nested trailing anchors");
assert.ok(!implSource.includes("new URLSearchParams("), "Experiment API sandbox must not rely on bare URLSearchParams");
assert.match(implSource, /this\._windowRegistry\s*=\s*new Map\(\)/, "windowRegistry must live on ExtensionAPI singleton instance, not per-context getAPI closure");
assert.match(implSource, /createElementNS\(SVG_NS,\s*"svg"\)/, "XHTML toolbar chevron SVG must be created with SVG namespace");
assert.match(implSource, /onShutdown\(/, "Experiment API must clean up in onShutdown");

const assistantJs = readFileSync(resolve(addon, "compose/assistant.js"), "utf8");
assert.match(assistantJs, /state\.isSending/, "sendInstruction must guard re-entrant sends across async editor reads");

console.log("Compose AI assistant manifest, schema, core logic, UI, and regression locks all passed.");
