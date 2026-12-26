(function (root) {
  "use strict";

  const PROVIDER_CONFIGS = {
    ollama: {
      apiUrl: "http://localhost:11434",
      apiKey: "",
      model: "llama3.1",
      hint: "Ollama 默认地址: http://localhost:11434"
    },
    volcano: {
      apiUrl: "https://ark.cn-beijing.volces.com/api/v3",
      apiKey: "",
      model: "doubao-seed-translation-250915",
      hint: "火山方舟 API 地址"
    },
    aliyun: {
      apiUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      apiKey: "",
      model: "qwen-plus",
      hint: "阿里云百炼 API 地址"
    },
    google: {
      apiUrl: "https://translation.googleapis.com/language/translate/v2",
      apiKey: "",
      model: "",
      hint: "Google Cloud Translation API"
    },
    libretranslate: {
      apiUrl: "https://libretranslate.de",
      apiKey: "",
      model: "",
      hint: "LibreTranslate 公共实例"
    },
    custom: {
      apiUrl: "",
      apiKey: "",
      model: "",
      hint: "自定义 OpenAI 兼容接口地址"
    }
  };

  const VOLCANO_MODEL_PRESETS = [
    "doubao-seed-translation-250915",
    "doubao-seed-translation-250728",
    "doubao-seed-2-0-lite-260428",
    "doubao-seed-2-0-mini-260428",
    "doubao-seed-2-0-pro-260215",
    "doubao-seed-2-0-lite-260215",
    "doubao-seed-2-0-mini-260215",
    "doubao-seed-2-0-code-preview-260215",
    "doubao-seed-1-8-251228",
    "doubao-seed-character-251128",
    "doubao-seed-code-preview-251028",
    "doubao-seed-1-6-251015",
    "doubao-seed-1-6-flash-250828",
    "doubao-seed-1-6-flash-250715",
    "doubao-seed-1-6-thinking-250715",
    "doubao-seed-1-6-flash-250615",
    "doubao-seed-1-6-vision-250815",
    "doubao-seed-1-6-250615",
    "doubao-1-5-pro-32k-250115",
    "doubao-1-5-pro-32k-character-250715",
    "doubao-1-5-lite-32k-250115",
    "doubao-1-5-vision-pro-32k-250115",
    "glm-4-7-251222",
    "deepseek-v4-pro-260425",
    "deepseek-v4-flash-260425",
    "deepseek-v3-2-251201",
    "deepseek-v3-1-terminus",
    "deepseek-v3-241226",
    "deepseek-r1-250120",
    "deepseek-r1-distill-qwen-32b-250120",
    "deepseek-r1-distill-qwen-37b-250120",
    "kimi-k2-250905",
    "kimi-k2-250711"
  ];

  const MODEL_PRESETS = {
    ollama: ["llama3.1"],
    volcano: VOLCANO_MODEL_PRESETS.slice(),
    aliyun: ["qwen-plus", "qwen-turbo", "qwen-max"],
    custom: []
  };

  const MODEL_ALIASES = {
    volcano: {
      "doubao-pro-32k": "doubao-1-5-pro-32k-250115",
      "doubao-seed-translation": "doubao-seed-translation-250915",
      "doubao-1.5-pro-32k": "doubao-1-5-pro-32k-250115",
      "doubao-1.5-lite-32k": "doubao-1-5-lite-32k-250115",
      "doubao-seed-1.6-flash": "doubao-seed-1-6-flash-250615",
      "doubao-seed-1.6": "doubao-seed-1-6-250615",
      "doubao-seed-2.0-lite": "doubao-seed-2-0-lite-260428",
      "doubao-seed-2.0-mini": "doubao-seed-2-0-mini-260428",
      "doubao-seed-2.0-pro": "doubao-seed-2-0-pro-260215",
      "deepseek-v3.2": "deepseek-v3-2-251201",
      "deepseek-v3.1": "deepseek-v3-1-terminus",
      "deepseek-v3": "deepseek-v3-241226",
      "deepseek-r1": "deepseek-r1-250120"
    }
  };

  const DEFAULT_COMPOSE_MODELS = {
    ollama: "llama3.1",
    volcano: "doubao-seed-2-0-lite-260428",
    aliyun: "qwen-plus"
  };

  const LANGUAGE_LABELS = {
    follow: "跟随原邮件语言（无原邮件时默认与用户输入语言一致）",
    zh: "简体中文",
    en: "English（地道自然商务/日常英语）",
    ja: "日本語"
  };

  const TONE_LABELS = {
    professional: "专业得体",
    concise: "简洁直接",
    friendly: "亲切自然",
    tactful: "委婉礼貌",
    firm: "坚定明确"
  };

  const LENGTH_LABELS = {
    short: "简短精炼（2-4 句）",
    medium: "适中完整",
    detailed: "详细充分"
  };

  function uniqueValues(values) {
    return [...new Set((values || []).map(value => String(value || "").trim()).filter(Boolean))];
  }

  function isVolcanoTranslationModel(model) {
    return String(model || "").trim().startsWith("doubao-seed-translation");
  }

  function normalizeProviderModel(provider, model) {
    const normalized = String(model || "").trim();
    if (!normalized) {
      return "";
    }
    return MODEL_ALIASES[provider]?.[normalized] || normalized;
  }

  function getComposeModelPresets(provider) {
    const list = MODEL_PRESETS[provider] || [];
    if (provider === "volcano") {
      return list.filter(item => !isVolcanoTranslationModel(item));
    }
    return list.slice();
  }

  function resolveComposeModel(settings = {}, overrideModel = "") {
    const provider = settings.provider || "ollama";
    if (provider === "google" || provider === "libretranslate") {
      return {
        ok: false,
        code: "UNSUPPORTED_PROVIDER",
        provider,
        error: "当前服务仅支持翻译；AI 写信请在设置中切换为 Ollama、火山方舟、阿里云百炼或自定义 OpenAI 兼容接口"
      };
    }

    const config = PROVIDER_CONFIGS[provider] || PROVIDER_CONFIGS.custom;
    const apiUrl = String(settings.apiUrl || config.apiUrl || "").trim();
    const apiKey = String(settings.apiKey || "").trim();

    if (!apiUrl) {
      return {
        ok: false,
        code: "MISSING_API_URL",
        provider,
        error: "请先在扩展设置中填写 API 地址"
      };
    }

    if ((provider === "volcano" || provider === "aliyun") && !apiKey) {
      return {
        ok: false,
        code: "MISSING_API_KEY",
        provider,
        error: `请先在扩展设置中填写 ${provider === "volcano" ? "火山方舟" : "阿里云百炼"} API 密钥`
      };
    }

    const normalizedOverride = normalizeProviderModel(provider, overrideModel);
    const normalizedCompose = normalizeProviderModel(provider, settings.composeModel);
    const normalizedShared = normalizeProviderModel(provider, settings.model);

    let model = "";
    let source = "shared";
    let fallbackFrom = "";

    if (normalizedOverride) {
      if (provider === "volcano" && isVolcanoTranslationModel(normalizedOverride)) {
        model = DEFAULT_COMPOSE_MODELS.volcano;
        source = "fallback";
        fallbackFrom = normalizedOverride;
      } else {
        model = normalizedOverride;
        source = "override";
      }
    } else if (normalizedCompose) {
      if (provider === "volcano" && isVolcanoTranslationModel(normalizedCompose)) {
        model = DEFAULT_COMPOSE_MODELS.volcano;
        source = "fallback";
        fallbackFrom = normalizedCompose;
      } else {
        model = normalizedCompose;
        source = "composeModel";
      }
    } else if (normalizedShared) {
      if (provider === "volcano" && isVolcanoTranslationModel(normalizedShared)) {
        model = DEFAULT_COMPOSE_MODELS.volcano;
        source = "fallback";
        fallbackFrom = normalizedShared;
      } else {
        model = normalizedShared;
        source = "shared";
      }
    } else if (DEFAULT_COMPOSE_MODELS[provider]) {
      model = DEFAULT_COMPOSE_MODELS[provider];
      source = "fallback";
    }

    if (!model) {
      return {
        ok: false,
        code: "MISSING_MODEL",
        provider,
        error: "请先在扩展设置中指定可用于写信对话的模型名称"
      };
    }

    return {
      ok: true,
      provider,
      apiUrl,
      apiKey,
      model,
      source,
      fallbackFrom
    };
  }

  function truncateText(text, maxChars) {
    const normalized = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (!maxChars || normalized.length <= maxChars) {
      return normalized;
    }
    return `${normalized.slice(0, maxChars).trimEnd()}\n…（已截断，原长 ${normalized.length} 字）`;
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function plainTextToComposeHtml(text) {
    const normalized = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (!normalized) {
      return "";
    }

    const paragraphs = normalized.split(/\n{2,}/);
    return paragraphs
      .map(paragraph => {
        const lines = paragraph.split("\n").map(line => escapeHtml(line));
        return `<p>${lines.join("<br>")}</p>`;
      })
      .join("");
  }

  function normalizeThreadSubject(subject) {
    let value = String(subject || "").trim();
    let previous = "";
    while (value && value !== previous) {
      previous = value;
      value = value
        .replace(/^(?:\[(?:external|外部邮件)\]\s*)+/i, "")
        .replace(/^(?:re|fw|fwd|aw|sv|回复|转发|答复)\s*(?:\[\d+\])?\s*[:：]\s*/i, "")
        .trim();
    }
    return value.toLowerCase();
  }

  function parseAssistantReply(rawText, options = {}) {
    const { isStreaming = false, mode = "draft" } = options;
    const text = String(rawText || "").replace(/\r\n?/g, "\n");

    let subject = "";
    let draftBody = "";
    let hasBodyTag = false;
    let bodyStreaming = false;
    let commentary = text;

    const subjectCompleteMatch = text.match(/<mail-subject>\s*([\s\S]*?)\s*<\/mail-subject>/i);
    if (subjectCompleteMatch) {
      subject = subjectCompleteMatch[1].trim();
      commentary = commentary.replace(subjectCompleteMatch[0], "");
    } else if (isStreaming) {
      const openSubject = text.match(/<mail-subject>([\s\S]*)$/i);
      if (openSubject) {
        subject = openSubject[1].trim();
        commentary = commentary.replace(openSubject[0], "");
      }
    }

    const bodyMatches = [...text.matchAll(/<mail-body>\s*([\s\S]*?)\s*<\/mail-body>/gi)];
    if (bodyMatches.length > 0) {
      hasBodyTag = true;
      draftBody = bodyMatches[bodyMatches.length - 1][1].trim();
      for (const match of bodyMatches) {
        commentary = commentary.replace(match[0], "");
      }
    } else {
      const openBodyIndex = text.search(/<mail-body>/i);
      if (openBodyIndex !== -1) {
        hasBodyTag = true;
        bodyStreaming = isStreaming;
        const afterOpen = text.slice(openBodyIndex).replace(/^<mail-body>/i, "");
        draftBody = afterOpen.replace(/<\/mail-body>[\s\S]*$/i, "").trim();
        commentary = text.slice(0, openBodyIndex);
      }
    }

    // Remove stray partial closing tags while streaming
    if (isStreaming) {
      commentary = commentary.replace(/<\/?mail-(?:body|subject)?[^>]*$/i, "");
      draftBody = draftBody.replace(/<\/mail-b(?:o(?:d(?:y)?)?)?$/i, "").trim();
    }

    // Fallback when model forgets <mail-body> in draft/polish mode after completion
    if (!hasBodyTag && !isStreaming && (mode === "draft" || mode === "polish")) {
      const trimmed = text.trim();
      const fencedMatch = trimmed.match(/^```(?:text|markdown|email|mail)?\n([\s\S]*?)\n```$/i);
      if (fencedMatch) {
        draftBody = fencedMatch[1].trim();
        commentary = "";
      } else if (trimmed) {
        const inlineFence = trimmed.match(/```(?:text|markdown|email|mail)?\n([\s\S]*?)\n```/i);
        if (inlineFence) {
          draftBody = inlineFence[1].trim();
          commentary = trimmed.replace(inlineFence[0], "").trim();
        } else {
          draftBody = trimmed;
          commentary = "";
        }
      }
    }

    commentary = commentary
      .replace(/<\/?mail-(?:body|subject)>/gi, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return {
      raw: text,
      subject,
      draftBody,
      commentary,
      hasDraft: Boolean(draftBody),
      bodyStreaming
    };
  }

  function splitDraftAndTrailing(plainText) {
    const normalized = String(plainText || "").replace(/\r\n?/g, "\n");
    if (!normalized) {
      return { draft: "", trailing: "" };
    }

    const lines = normalized.split("\n");
    let splitIndex = -1;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();

      if (line === "-- " || trimmed === "--") {
        splitIndex = i;
        break;
      }

      if (
        /^在\s*\d{4}[/-]\d{1,2}[/-]\d{1,2}.*写道[:：]\s*$/u.test(trimmed) ||
        /^On\s+.+wrote:\s*$/i.test(trimmed) ||
        /^-{4,}\s*(?:Forwarded Message|Original Message|转发的消息|原始邮件)/i.test(trimmed) ||
        /^_{5,}\s*$/.test(trimmed)
      ) {
        splitIndex = i;
        break;
      }

      if (/^>\s?/.test(line)) {
        splitIndex = i;
        break;
      }
    }

    if (splitIndex === -1) {
      return {
        draft: normalized.trim(),
        trailing: ""
      };
    }

    return {
      draft: lines.slice(0, splitIndex).join("\n").trim(),
      trailing: lines.slice(splitIndex).join("\n").replace(/^\n+/, "")
    };
  }

  function mergeDraftWithTrailing(newDraft, trailing) {
    const cleanDraft = String(newDraft || "").replace(/\r\n?/g, "\n").trim();
    const cleanTrailing = String(trailing || "").replace(/\r\n?/g, "\n").replace(/^\n+/, "");
    if (!cleanTrailing) {
      return cleanDraft;
    }
    if (!cleanDraft) {
      return cleanTrailing;
    }
    return `${cleanDraft}\n\n${cleanTrailing}`;
  }

  function tokenizeForDiff(text) {
    const normalized = String(text || "").replace(/\r\n?/g, "\n");
    const tokens = [];
    const regex = /[\u4e00-\u9fff]|[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)?|\n|[ \t]+|./gu;
    let match;
    while ((match = regex.exec(normalized)) !== null) {
      tokens.push(match[0]);
    }
    return tokens;
  }

  function mergeDiffSegments(segments) {
    const merged = [];
    for (const seg of segments) {
      if (!seg.text) {
        continue;
      }
      const prev = merged[merged.length - 1];
      if (prev && prev.type === seg.type) {
        prev.text += seg.text;
      } else {
        merged.push({ type: seg.type, text: seg.text });
      }
    }
    return merged;
  }

  function computeLcsDiff(a, b) {
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        if (a[i] === b[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    const segments = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        segments.push({ type: "equal", text: a[i] });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        segments.push({ type: "delete", text: a[i] });
        i += 1;
      } else {
        segments.push({ type: "insert", text: b[j] });
        j += 1;
      }
    }
    while (i < n) {
      segments.push({ type: "delete", text: a[i] });
      i += 1;
    }
    while (j < m) {
      segments.push({ type: "insert", text: b[j] });
      j += 1;
    }
    return mergeDiffSegments(segments);
  }

  function computeTextDiff(original, revised) {
    const left = String(original || "").replace(/\r\n?/g, "\n");
    const right = String(revised || "").replace(/\r\n?/g, "\n");
    if (left === right) {
      return left ? [{ type: "equal", text: left }] : [];
    }

    const tokensA = tokenizeForDiff(left);
    const tokensB = tokenizeForDiff(right);

    // Trim shared prefix/suffix before running LCS for speed
    let prefix = 0;
    while (prefix < tokensA.length && prefix < tokensB.length && tokensA[prefix] === tokensB[prefix]) {
      prefix += 1;
    }

    let suffix = 0;
    while (
      suffix < tokensA.length - prefix &&
      suffix < tokensB.length - prefix &&
      tokensA[tokensA.length - 1 - suffix] === tokensB[tokensB.length - 1 - suffix]
    ) {
      suffix += 1;
    }

    const midA = tokensA.slice(prefix, tokensA.length - suffix);
    const midB = tokensB.slice(prefix, tokensB.length - suffix);

    let midSegments;
    if (midA.length * midB.length > 400000) {
      // Fallback to line-level diff for very large texts
      const linesA = midA.join("").split(/(\n)/);
      const linesB = midB.join("").split(/(\n)/);
      if (linesA.length * linesB.length > 400000) {
        midSegments = [
          { type: "delete", text: midA.join("") },
          { type: "insert", text: midB.join("") }
        ];
      } else {
        midSegments = computeLcsDiff(linesA, linesB);
      }
    } else {
      midSegments = computeLcsDiff(midA, midB);
    }

    return mergeDiffSegments([
      { type: "equal", text: tokensA.slice(0, prefix).join("") },
      ...midSegments,
      { type: "equal", text: suffix > 0 ? tokensA.slice(tokensA.length - suffix).join("") : "" }
    ]);
  }

  function buildContextBlock(context = {}) {
    const sections = [];
    const compose = context.compose || {};
    const typeLabels = {
      new: "新邮件",
      reply: "回复邮件",
      forward: "转发邮件",
      draft: "草稿"
    };

    const metaLines = [
      `撰写类型：${typeLabels[compose.type] || compose.type || "撰写邮件"}`,
      compose.from ? `发件人（当前用户）：${compose.from}` : "",
      compose.to ? `收件人：${compose.to}` : "",
      compose.cc ? `抄送：${compose.cc}` : "",
      compose.subject ? `当前主题：${compose.subject}` : "当前主题：（未填写）"
    ].filter(Boolean);
    sections.push(`【当前撰写信息】\n${metaLines.join("\n")}`);

    if (context.includeOriginal && context.originalMessage?.text) {
      const orig = context.originalMessage;
      const origHeader = [
        orig.author ? `发件人：${orig.author}` : "",
        orig.date ? `时间：${orig.date}` : "",
        orig.subject ? `主题：${orig.subject}` : ""
      ].filter(Boolean).join(" | ");
      sections.push(
        `【待回复的原邮件】\n${origHeader ? `${origHeader}\n` : ""}${truncateText(orig.text, 6000)}`
      );
    }

    if (context.includeThread && Array.isArray(context.threadMessages) && context.threadMessages.length > 0) {
      const items = [];
      let totalChars = 0;
      for (const item of context.threadMessages.slice(0, 5)) {
        const remaining = 8000 - totalChars;
        if (remaining <= 200) {
          break;
        }
        const excerpt = truncateText(item.text || "", Math.min(2000, remaining));
        totalChars += excerpt.length;
        items.push(
          `--- 往来邮件 (${item.date || "未知时间"} | ${item.author || "未知发件人"}) ---\n${excerpt}`
        );
      }
      if (items.length > 0) {
        sections.push(`【同主题历史往来】\n${items.join("\n\n")}`);
      }
    }

    if (Array.isArray(context.selectedNotes) && context.selectedNotes.length > 0) {
      const noteItems = [];
      let totalNoteChars = 0;
      for (const note of context.selectedNotes) {
        const remaining = 5000 - totalNoteChars;
        if (remaining <= 150) {
          break;
        }
        const body = truncateText(note.bodyText || "", Math.min(2000, remaining));
        totalNoteChars += body.length;
        noteItems.push(`### ${note.title || "备忘录"}\n${body}`);
      }
      if (noteItems.length > 0) {
        sections.push(`【用户勾选参考的备忘录要点】\n${noteItems.join("\n\n")}`);
      }
    }

    if (context.selectionText) {
      sections.push(`【编辑区当前选中的文字】\n${truncateText(context.selectionText, 4000)}`);
    } else if (context.draftText) {
      sections.push(`【编辑区当前已写草稿】\n${truncateText(context.draftText, 4000)}`);
    }

    return sections.join("\n\n");
  }

  function buildComposeMessages(params = {}) {
    const {
      mode = "draft",
      language = "follow",
      tone = "professional",
      length = "medium",
      context = {},
      history = [],
      userInstruction = ""
    } = params;

    const languageSpec = LANGUAGE_LABELS[language] || LANGUAGE_LABELS.follow;
    const toneSpec = TONE_LABELS[tone] || TONE_LABELS.professional;
    const lengthSpec = LENGTH_LABELS[length] || LENGTH_LABELS.medium;

    const systemLines = [
      "你是 Thunderbird 邮件客户端内置的 AI 写信与沟通助手，帮助用户起草回信、润色文字和讨论邮件策略。",
      "核心准则：",
      "1. 严格基于提供的邮件原文、历史往来与备忘录要点作答，绝不编造金额、日期、账号、退款或未提及的承诺；如缺少关键信息，在正文中用 [待补充: ...] 清晰标出。",
      "2. 输出格式协议（必须严格遵守）：",
      "   - 当你的回复包含可直接写入编辑区的邮件正文或润色后的文字时，必须把纯净待发送内容完整放入 <mail-body> 与 </mail-body> 标签之间；标签内不要夹带“好的，为您生成如下回信”等寒暄说明，也不要使用 Markdown 代码块。",
      "   - 如果是新写邮件且当前没有主题，或用户明确要求拟定主题，可额外用 <mail-subject>主题内容</mail-subject> 给出建议主题。",
      "   - 如需给用户补充简短说明、注意事项或修改解释，请放在 <mail-body> 标签之外，保持简洁（1-3 句）。",
      "   - 如果用户当前只是讨论、分析风险或咨询策略且未要求出稿，直接用清晰中文回答，不要输出 <mail-body> 标签。",
      "3. 偏好设定：",
      `   - 当前模式：${mode === "polish" ? "润色改写" : mode === "discuss" ? "讨论分析" : "智能起草"}`,
      `   - 目标语言：${languageSpec}`,
      `   - 期望语气：${toneSpec}`,
      `   - 篇幅长度：${lengthSpec}`,
      "4. 如果是润色“当前选中的文字”，<mail-body> 中只输出对应选中段落改写后的纯净结果，不要擅自补写整封信的称呼和落款（除非原文如此）。"
    ];

    const contextBlock = buildContextBlock(context);
    const messages = [
      { role: "system", content: systemLines.join("\n") }
    ];

    if (contextBlock) {
      messages.push({
        role: "user",
        content: `以下是本次邮件上下文（供全部对话参考，不要重复复述）：\n\n${contextBlock}`
      });
      messages.push({
        role: "assistant",
        content: "已收到邮件上下文，请告诉我你的回复意图、润色要求或想讨论的问题。"
      });
    }

    for (const item of history) {
      if (!item || (item.role !== "user" && item.role !== "assistant")) {
        continue;
      }
      const content = String(item.content || "").trim();
      if (!content) {
        continue;
      }
      messages.push({ role: item.role, content });
    }

    const finalInstruction = String(userInstruction || "").trim();
    if (finalInstruction) {
      messages.push({ role: "user", content: finalInstruction });
    }

    return messages;
  }

  function extractDeltaContent(deltaContent) {
    if (typeof deltaContent === "string") {
      return deltaContent;
    }
    if (Array.isArray(deltaContent)) {
      return deltaContent
        .map(part => {
          if (typeof part === "string") {
            return part;
          }
          if (part && typeof part.text === "string") {
            return part.text;
          }
          return "";
        })
        .join("");
    }
    return "";
  }

  function parseOpenAISseLine(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed || trimmed.startsWith(":")) {
      return null;
    }
    if (!trimmed.startsWith("data:")) {
      return null;
    }
    const payload = trimmed.slice(5).trim();
    if (!payload) {
      return null;
    }
    if (payload === "[DONE]") {
      return { done: true, delta: "" };
    }
    try {
      const parsed = JSON.parse(payload);
      if (parsed?.error?.message) {
        return { error: parsed.error.message };
      }
      const choice = parsed?.choices?.[0];
      const delta = extractDeltaContent(choice?.delta?.content ?? choice?.message?.content ?? "");
      return {
        done: Boolean(choice?.finish_reason && !delta),
        delta
      };
    } catch {
      return null;
    }
  }

  function parseOllamaStreamLine(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed) {
      return null;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed?.error) {
        return { error: String(parsed.error) };
      }
      const delta = String(parsed?.message?.content ?? parsed?.response ?? "");
      return {
        done: Boolean(parsed?.done),
        delta
      };
    } catch {
      return null;
    }
  }

  const ComposeCore = {
    PROVIDER_CONFIGS,
    VOLCANO_MODEL_PRESETS,
    MODEL_PRESETS,
    MODEL_ALIASES,
    DEFAULT_COMPOSE_MODELS,
    LANGUAGE_LABELS,
    TONE_LABELS,
    LENGTH_LABELS,
    uniqueValues,
    isVolcanoTranslationModel,
    normalizeProviderModel,
    getComposeModelPresets,
    resolveComposeModel,
    truncateText,
    escapeHtml,
    plainTextToComposeHtml,
    normalizeThreadSubject,
    parseAssistantReply,
    splitDraftAndTrailing,
    mergeDraftWithTrailing,
    computeTextDiff,
    buildContextBlock,
    buildComposeMessages,
    parseOpenAISseLine,
    parseOllamaStreamLine
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = ComposeCore;
  }
  if (root) {
    root.ComposeCore = ComposeCore;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
