(function () {
  "use strict";

  const extensionApi = globalThis.messenger || globalThis.browser;
  const core = globalThis.ComposeCore;
  const params = new URLSearchParams(window.location.search);

  const state = {
    winId: params.get("winId") || "",
    tabId: params.get("tabId") ? Number(params.get("tabId")) : null,
    mode: "draft",
    language: "follow",
    tone: "professional",
    length: "medium",
    selectedModel: "",
    includeOriginal: true,
    includeThread: false,
    threadLoaded: false,
    threadLoading: false,
    threadMessages: [],
    compose: null,
    originalMessage: null,
    relatedNotes: [],
    allNotesCache: [],
    selectedNoteIds: new Set(),
    selectionText: "",
    aiSettings: null,
    turns: [],
    isSending: false,
    isStreaming: false,
    activeRequestId: "",
    toastTimer: null
  };

  const els = {
    modeButtons: Array.from(document.querySelectorAll(".segment-btn")),
    modelSelect: document.getElementById("model-select"),
    newChatBtn: document.getElementById("new-chat-btn"),
    closeSidebarBtn: document.getElementById("close-sidebar-btn"),
    configBanner: document.getElementById("config-banner"),
    configBannerText: document.getElementById("config-banner-text"),
    openOptionsBtn: document.getElementById("open-options-btn"),

    originalPillGroup: document.getElementById("original-pill-group"),
    toggleOriginalBtn: document.getElementById("toggle-original-btn"),
    previewOriginalBtn: document.getElementById("preview-original-btn"),
    originalPreview: document.getElementById("original-preview"),
    originalPreviewTitle: document.getElementById("original-preview-title"),
    originalPreviewMeta: document.getElementById("original-preview-meta"),
    originalPreviewBody: document.getElementById("original-preview-body"),
    closeOriginalPreviewBtn: document.getElementById("close-original-preview-btn"),

    toggleThreadBtn: document.getElementById("toggle-thread-btn"),
    threadCountBadge: document.getElementById("thread-count-badge"),

    notesPickerBtn: document.getElementById("notes-picker-btn"),
    notesPillLabel: document.getElementById("notes-pill-label"),
    notesCountBadge: document.getElementById("notes-count-badge"),
    notesDrawer: document.getElementById("notes-drawer"),
    selectRelatedNotesBtn: document.getElementById("select-related-notes-btn"),
    clearNotesBtn: document.getElementById("clear-notes-btn"),
    closeNotesDrawerBtn: document.getElementById("close-notes-drawer-btn"),
    notesSearchInput: document.getElementById("notes-search-input"),
    notesList: document.getElementById("notes-list"),

    selectionPillBtn: document.getElementById("selection-pill-btn"),
    selectionPillText: document.getElementById("selection-pill-text"),

    draftControls: document.getElementById("draft-controls"),
    polishControls: document.getElementById("polish-controls"),
    discussControls: document.getElementById("discuss-controls"),
    languageSelect: document.getElementById("language-select"),
    toneSelect: document.getElementById("tone-select"),
    lengthSelect: document.getElementById("length-select"),
    polishChips: Array.from(document.querySelectorAll("[data-polish]")),
    discussChips: Array.from(document.querySelectorAll("[data-discuss]")),

    chatFeed: document.getElementById("chat-feed"),
    promptInput: document.getElementById("prompt-input"),
    sendBtn: document.getElementById("send-btn"),
    stopBtn: document.getElementById("stop-btn"),
    toast: document.getElementById("toast")
  };

  const POLISH_PROMPTS = {
    polish: {
      label: "润色当前文字",
      instruction: "请润色这段文字，保持原意不变，使表达更自然、流畅、专业得体。"
    },
    proofread: {
      label: "检查纠错",
      instruction: "请检查并修正拼写、语法、标点与表达错误，尽量少改动原句结构。"
    },
    formal: {
      label: "改得更正式",
      instruction: "请将这段文字改写为更正式、专业的商务邮件表达。"
    },
    concise: {
      label: "精简压缩",
      instruction: "请在不丢失关键信息的前提下，把这段文字改得更精简、重点更突出。"
    },
    tactful: {
      label: "改得更委婉",
      instruction: "请保留核心立场，但将语气调整得更礼貌、委婉、易于对方接受。"
    },
    translate_en: {
      label: "译为地道英文",
      instruction: "请将这段文字改写/翻译为地道自然的英文邮件表达。"
    },
    translate_zh: {
      label: "译为流畅中文",
      instruction: "请将这段文字改写/翻译为自然流畅的简体中文邮件表达。"
    }
  };

  const DISCUSS_PROMPTS = {
    analyze: {
      label: "提炼原信要点",
      instruction: "请先帮我提炼这封邮件的核心诉求、关键信息和需要我回复的事项，暂不生成邮件正文。"
    },
    risks: {
      label: "排查注意与风险点",
      instruction: "请帮我检查这封邮件中有哪些需要注意的限制、隐含条件或潜在风险，回复前我应该确认什么？暂不生成邮件正文。"
    },
    strategy: {
      label: "提供回复思路",
      instruction: "基于这封邮件和已勾选的上下文，给我 2 到 3 种不同立场的回复思路与简短要点，暂不生成完整邮件正文。"
    }
  };

  let streamPort = null;

  function showToast(message) {
    if (!message) {
      return;
    }
    if (state.toastTimer !== null) {
      clearTimeout(state.toastTimer);
    }
    els.toast.textContent = message;
    els.toast.hidden = false;
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
      state.toastTimer = null;
    }, 2400);
  }

  function autoResizeInput() {
    els.promptInput.style.height = "auto";
    els.promptInput.style.height = `${Math.min(128, Math.max(44, els.promptInput.scrollHeight))}px`;
  }

  function setMode(nextMode) {
    state.mode = nextMode;
    els.modeButtons.forEach(btn => {
      const active = btn.dataset.mode === nextMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    els.draftControls.hidden = nextMode !== "draft";
    els.polishControls.hidden = nextMode !== "polish";
    els.discussControls.hidden = nextMode !== "discuss";

    if (nextMode === "draft") {
      els.promptInput.placeholder = state.originalMessage
        ? "输入回复意图，例如：确认删除，并询问预计完成时间…"
        : "输入写信意图，我来帮你起草…";
    } else if (nextMode === "polish") {
      els.promptInput.placeholder = state.selectionText
        ? "输入对选中文字的润色要求，或直接点击上方快捷芯片…"
        : "输入对当前草稿的润色要求，或点击上方快捷芯片…";
    } else {
      els.promptInput.placeholder = "就这封邮件提问、讨论风险或商量回复策略…";
    }

    if (state.turns.length === 0) {
      renderChatFeed();
    }
  }

  function renderModelSelect() {
    const ai = state.aiSettings;
    els.modelSelect.innerHTML = "";

    if (!ai || !ai.resolved?.ok) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "未配置模型";
      els.modelSelect.appendChild(option);
      els.modelSelect.disabled = true;

      els.configBannerText.textContent = ai?.resolved?.error || "请先配置可用于写信对话的 AI 服务";
      els.configBanner.hidden = false;
      return;
    }

    els.configBanner.hidden = true;
    els.modelSelect.disabled = false;

    const options = ai.modelOptions?.length ? ai.modelOptions : [ai.resolved.model];
    for (const modelName of options) {
      const option = document.createElement("option");
      option.value = modelName;
      option.textContent = modelName;
      els.modelSelect.appendChild(option);
    }

    const activeModel = state.selectedModel && options.includes(state.selectedModel)
      ? state.selectedModel
      : ai.resolved.model;
    state.selectedModel = activeModel;
    els.modelSelect.value = activeModel;

    els.modelSelect.title = ai.resolved.fallbackFrom
      ? `当前写信模型：${activeModel}（已从翻译模型 ${ai.resolved.fallbackFrom} 自动切换）`
      : `当前写信模型：${activeModel}`;
  }

  function renderContextBar() {
    const hasOriginal = Boolean(state.originalMessage?.text);
    els.originalPillGroup.hidden = !hasOriginal;
    els.toggleThreadBtn.hidden = !hasOriginal;

    els.toggleOriginalBtn.classList.toggle("is-active", state.includeOriginal);
    els.toggleOriginalBtn.setAttribute("aria-pressed", state.includeOriginal ? "true" : "false");

    els.toggleThreadBtn.classList.toggle("is-active", state.includeThread);
    els.toggleThreadBtn.setAttribute("aria-pressed", state.includeThread ? "true" : "false");
    if (state.threadLoading) {
      els.threadCountBadge.textContent = "…";
      els.threadCountBadge.hidden = false;
    } else if (state.includeThread && state.threadMessages.length > 0) {
      els.threadCountBadge.textContent = String(state.threadMessages.length);
      els.threadCountBadge.hidden = false;
    } else {
      els.threadCountBadge.hidden = true;
    }

    const selectedNotesCount = state.selectedNoteIds.size;
    const relatedCount = state.relatedNotes.length;
    els.notesPickerBtn.classList.toggle("is-active", selectedNotesCount > 0);
    if (selectedNotesCount > 0) {
      els.notesPillLabel.textContent = "已引备忘录";
      els.notesCountBadge.textContent = String(selectedNotesCount);
      els.notesCountBadge.hidden = false;
    } else if (relatedCount > 0) {
      els.notesPillLabel.textContent = "关联备忘录";
      els.notesCountBadge.textContent = String(relatedCount);
      els.notesCountBadge.hidden = false;
    } else {
      els.notesPillLabel.textContent = "引用备忘录";
      els.notesCountBadge.hidden = true;
    }

    if (state.selectionText) {
      els.selectionPillText.textContent = `已选 ${state.selectionText.length} 字`;
      els.selectionPillBtn.hidden = false;
    } else {
      els.selectionPillBtn.hidden = true;
    }

    if (hasOriginal) {
      els.originalPreviewTitle.textContent = state.originalMessage.subject || "原邮件摘录";
      els.originalPreviewMeta.textContent = [
        state.originalMessage.author,
        state.originalMessage.date
      ].filter(Boolean).join(" · ");
      els.originalPreviewBody.textContent = core.truncateText(state.originalMessage.text, 2400);
    }
  }

  function getMergedNotesList() {
    const byId = new Map();
    for (const note of state.relatedNotes) {
      byId.set(note.id, { ...note, isRelated: true });
    }
    for (const note of state.allNotesCache) {
      if (!byId.has(note.id)) {
        byId.set(note.id, { ...note, isRelated: false });
      }
    }
    return [...byId.values()];
  }

  function getSelectedNoteObjects() {
    const merged = getMergedNotesList();
    return merged.filter(note => state.selectedNoteIds.has(note.id));
  }

  function renderNotesDrawerList() {
    const query = els.notesSearchInput.value.trim().toLowerCase();
    const notes = getMergedNotesList().filter(note => {
      if (!query) {
        return true;
      }
      return (
        note.title.toLowerCase().includes(query) ||
        note.bodyText.toLowerCase().includes(query)
      );
    });

    els.selectRelatedNotesBtn.hidden = state.relatedNotes.length === 0;
    els.clearNotesBtn.hidden = state.selectedNoteIds.size === 0;
    els.notesList.innerHTML = "";

    if (notes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "notes-empty";
      empty.textContent = query ? "未找到匹配的备忘录" : "暂无可引用的备忘录";
      els.notesList.appendChild(empty);
      return;
    }

    for (const note of notes) {
      const selected = state.selectedNoteIds.has(note.id);
      const rowWrap = document.createElement("div");
      rowWrap.setAttribute("role", "listitem");

      const item = document.createElement("button");
      item.type = "button";
      item.className = `note-item${selected ? " is-selected" : ""}`;
      item.setAttribute("aria-pressed", selected ? "true" : "false");

      const check = document.createElement("span");
      check.className = "note-check";
      check.textContent = selected ? "✓" : "";

      const info = document.createElement("div");
      info.className = "note-info";

      const titleRow = document.createElement("div");
      titleRow.className = "note-title-row";
      const titleEl = document.createElement("span");
      titleEl.className = "note-title";
      titleEl.textContent = note.title;
      titleRow.appendChild(titleEl);

      if (note.isRelated) {
        const tag = document.createElement("span");
        tag.className = "note-tag";
        tag.textContent = "关联";
        titleRow.appendChild(tag);
      }

      const excerpt = document.createElement("div");
      excerpt.className = "note-excerpt";
      excerpt.textContent = note.excerpt || "（无正文内容）";

      info.appendChild(titleRow);
      info.appendChild(excerpt);
      item.appendChild(check);
      item.appendChild(info);

      item.addEventListener("click", () => {
        if (state.selectedNoteIds.has(note.id)) {
          state.selectedNoteIds.delete(note.id);
        } else {
          state.selectedNoteIds.add(note.id);
        }
        renderContextBar();
        renderNotesDrawerList();
      });

      rowWrap.appendChild(item);
      els.notesList.appendChild(rowWrap);
    }
  }

  async function refreshAllNotes(query = "") {
    try {
      const response = await extensionApi.runtime.sendMessage({
        action: "composeSearchNotes",
        query
      });
      if (response?.success && Array.isArray(response.notes)) {
        state.allNotesCache = response.notes;
      }
    } catch {
      // Ignore transient lookup failures
    }
    renderNotesDrawerList();
  }

  async function readCurrentEditorState() {
    if (state.winId && extensionApi.composeAssistant?.getEditorState) {
      const editorState = await extensionApi.composeAssistant.getEditorState(state.winId).catch(() => null);
      if (editorState) {
        if (editorState.tabId !== null && editorState.tabId !== undefined) {
          state.tabId = Number(editorState.tabId);
        }
        state.selectionText = String(editorState.selectionText || "").trim();
        renderContextBar();
        return editorState;
      }
    }
    return {
      selectionText: state.selectionText || "",
      draftText: "",
      fullText: "",
      isPlainText: Boolean(state.compose?.isPlainText),
      subject: state.compose?.subject || ""
    };
  }

  async function loadContext(options = {}) {
    const { preserveChat = false } = options;
    const response = await extensionApi.runtime.sendMessage({
      action: "composeGetContext",
      tabId: state.tabId,
      winId: state.winId
    }).catch(error => ({ success: false, error: error.message }));

    if (!response?.success) {
      showToast(response?.error || "读取邮件上下文失败");
      return;
    }

    const ctx = response.context;
    if (ctx.tabId !== null && ctx.tabId !== undefined) {
      state.tabId = Number(ctx.tabId);
    }
    state.compose = ctx.compose;
    state.originalMessage = ctx.originalMessage;
    state.includeOriginal = Boolean(ctx.originalMessage?.text);
    state.relatedNotes = Array.isArray(ctx.relatedNotes) ? ctx.relatedNotes : [];
    state.aiSettings = ctx.aiSettings;

    if (!preserveChat) {
      state.includeThread = false;
      state.threadLoaded = false;
      state.threadMessages = [];
      state.selectedNoteIds.clear();
    }

    renderModelSelect();
    await readCurrentEditorState();
    renderContextBar();
    setMode(state.mode);
    registerStreamPort();
  }

  async function toggleThreadHistory() {
    if (!state.originalMessage) {
      return;
    }

    if (state.includeThread) {
      state.includeThread = false;
      renderContextBar();
      return;
    }

    state.includeThread = true;
    if (state.threadLoaded) {
      renderContextBar();
      return;
    }

    state.threadLoading = true;
    renderContextBar();
    try {
      const response = await extensionApi.runtime.sendMessage({
        action: "composeGetThreadHistory",
        tabId: state.tabId,
        relatedMessageId: state.originalMessage.id
      });
      if (response?.success) {
        state.threadMessages = Array.isArray(response.messages) ? response.messages : [];
        const existingIds = new Set(state.relatedNotes.map(n => n.id));
        for (const note of response.relatedNotes || []) {
          if (!existingIds.has(note.id)) {
            state.relatedNotes.push(note);
            existingIds.add(note.id);
          }
        }
        state.threadLoaded = true;
        showToast(
          state.threadMessages.length > 0
            ? `已载入 ${state.threadMessages.length} 封同主题往来邮件`
            : "未找到更多同主题历史往来"
        );
      } else {
        state.includeThread = false;
        showToast(response?.error || "载入历史往来失败");
      }
    } catch (error) {
      state.includeThread = false;
      showToast(error.message || "载入历史往来失败");
    } finally {
      state.threadLoading = false;
      renderContextBar();
    }
  }

  async function applyTextToEditor(mode, text) {
    const cleanText = String(text || "").trim();
    if (!cleanText) {
      return;
    }

    try {
      let result = null;
      if (state.winId && extensionApi.composeAssistant?.applyTextToEditor) {
        result = await extensionApi.composeAssistant.applyTextToEditor(state.winId, {
          mode,
          text: cleanText
        });
      } else {
        const fallback = await extensionApi.runtime.sendMessage({
          action: "composeApplyFallback",
          tabId: state.tabId,
          winId: state.winId,
          mode,
          text: cleanText
        });
        if (!fallback?.success) {
          throw new Error(fallback?.error || "写入失败");
        }
        result = fallback;
      }

      if (mode === "apply_subject") {
        showToast("已更新邮件主题");
      } else if (mode === "replace_selection") {
        showToast(
          result?.fallbackToCursor
            ? "未检测到选区，已插入光标处（Cmd+Z 可撤销）"
            : "已替换选中内容（Cmd+Z 可撤销）"
        );
      } else if (mode === "replace_draft") {
        showToast("已替换草稿，保留原信引文与签名（Cmd+Z 可撤销）");
      } else {
        showToast("已插入编辑区（Cmd+Z 可撤销）");
      }

      await readCurrentEditorState();
    } catch (error) {
      // Try standard compose API fallback on native editor failure
      try {
        const fallback = await extensionApi.runtime.sendMessage({
          action: "composeApplyFallback",
          tabId: state.tabId,
          winId: state.winId,
          mode,
          text: cleanText
        });
        if (fallback?.success) {
          showToast(mode === "apply_subject" ? "已更新邮件主题" : "已写入编辑区");
          return;
        }
      } catch {}
      showToast(error?.message || "写入编辑区失败");
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制到剪贴板");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      showToast("已复制到剪贴板");
    }
  }

  function renderDiffContent(container, baseline, revised) {
    const segments = core.computeTextDiff(baseline, revised);
    container.textContent = "";
    for (const seg of segments) {
      if (seg.type === "equal") {
        container.appendChild(document.createTextNode(seg.text));
      } else {
        const span = document.createElement("span");
        span.className = seg.type === "delete" ? "diff-del" : "diff-add";
        span.textContent = seg.text;
        container.appendChild(span);
      }
    }
  }

  function renderChatFeed() {
    els.chatFeed.innerHTML = "";

    if (state.turns.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const title = document.createElement("div");
      title.className = "empty-title";
      const sub = document.createElement("div");
      if (state.mode === "polish") {
        title.textContent = "润色与改写";
        sub.textContent = state.selectionText
          ? "已检测到选区，点击上方芯片或输入具体修改要求。"
          : "选中正文文字，或直接点击上方芯片润色当前草稿。";
      } else if (state.mode === "discuss") {
        title.textContent = "讨论与分析";
        sub.textContent = "就原邮件提炼要点、排查风险或先商量回复策略。";
      } else {
        title.textContent = state.originalMessage ? "智能生成回信" : "智能起草邮件";
        sub.textContent = "输入简短意图即可出稿，支持继续多轮讨论优化。";
      }
      empty.appendChild(title);
      empty.appendChild(sub);
      els.chatFeed.appendChild(empty);
      return;
    }

    for (const turn of state.turns) {
      const row = document.createElement("div");
      row.className = `msg-row ${turn.role === "user" ? "is-user" : "is-assistant"}`;

      if (turn.role === "user") {
        const bubble = document.createElement("div");
        bubble.className = "user-bubble";
        bubble.textContent = turn.displayText || turn.content;
        row.appendChild(bubble);
        els.chatFeed.appendChild(row);
        continue;
      }

      if (turn.error) {
        const errEl = document.createElement("div");
        errEl.className = "assistant-error";
        errEl.textContent = turn.error;
        row.appendChild(errEl);
        els.chatFeed.appendChild(row);
        continue;
      }

      const parsed = core.parseAssistantReply(turn.rawText || "", {
        isStreaming: Boolean(turn.streaming),
        mode: turn.mode || "draft"
      });

      if (parsed.commentary) {
        const commentaryEl = document.createElement("div");
        commentaryEl.className = "assistant-commentary";
        commentaryEl.textContent = parsed.commentary;
        row.appendChild(commentaryEl);
      }

      if (parsed.hasDraft) {
        const card = document.createElement("section");
        card.className = "draft-card";

        if (parsed.subject) {
          const subjectRow = document.createElement("div");
          subjectRow.className = "draft-subject-row";
          const subjectText = document.createElement("span");
          subjectText.className = "draft-subject-text";
          subjectText.textContent = `主题：${parsed.subject}`;
          subjectText.title = parsed.subject;

          const applySubjBtn = document.createElement("button");
          applySubjBtn.type = "button";
          applySubjBtn.className = "text-btn";
          applySubjBtn.textContent = "应用主题";
          applySubjBtn.disabled = Boolean(turn.streaming);
          applySubjBtn.addEventListener("click", () => {
            applyTextToEditor("apply_subject", parsed.subject);
          });

          subjectRow.appendChild(subjectText);
          subjectRow.appendChild(applySubjBtn);
          card.appendChild(subjectRow);
        }

        const bodyEl = document.createElement("div");
        bodyEl.className = "draft-body";
        const canDiff = Boolean(turn.baselineText) && !turn.streaming;
        if (canDiff && turn.showDiff) {
          renderDiffContent(bodyEl, turn.baselineText, parsed.draftBody);
        } else {
          bodyEl.textContent = parsed.draftBody;
        }
        card.appendChild(bodyEl);

        if (!turn.streaming) {
          const actions = document.createElement("div");
          actions.className = "draft-actions";

          if (turn.targetSelection) {
            const replaceSelBtn = document.createElement("button");
            replaceSelBtn.type = "button";
            replaceSelBtn.className = "card-btn is-primary";
            replaceSelBtn.textContent = "替换选中";
            replaceSelBtn.addEventListener("click", () => {
              applyTextToEditor("replace_selection", parsed.draftBody);
            });
            actions.appendChild(replaceSelBtn);

            const insertBtn = document.createElement("button");
            insertBtn.type = "button";
            insertBtn.className = "card-btn";
            insertBtn.textContent = "插入光标";
            insertBtn.addEventListener("click", () => {
              applyTextToEditor("insert_cursor", parsed.draftBody);
            });
            actions.appendChild(insertBtn);
          } else {
            const insertBtn = document.createElement("button");
            insertBtn.type = "button";
            insertBtn.className = "card-btn is-primary";
            insertBtn.textContent = "插入光标";
            insertBtn.addEventListener("click", () => {
              applyTextToEditor("insert_cursor", parsed.draftBody);
            });
            actions.appendChild(insertBtn);

            const replaceDraftBtn = document.createElement("button");
            replaceDraftBtn.type = "button";
            replaceDraftBtn.className = "card-btn";
            replaceDraftBtn.textContent = "替换草稿";
            replaceDraftBtn.addEventListener("click", () => {
              applyTextToEditor("replace_draft", parsed.draftBody);
            });
            actions.appendChild(replaceDraftBtn);
          }

          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "card-btn";
          copyBtn.textContent = "复制";
          copyBtn.addEventListener("click", () => {
            copyText(parsed.draftBody);
          });
          actions.appendChild(copyBtn);

          if (canDiff) {
            const diffBtn = document.createElement("button");
            diffBtn.type = "button";
            diffBtn.className = `card-btn card-btn-spacer${turn.showDiff ? " is-active" : ""}`;
            diffBtn.textContent = turn.showDiff ? "成稿" : "对比";
            diffBtn.addEventListener("click", () => {
              turn.showDiff = !turn.showDiff;
              renderChatFeed();
            });
            actions.appendChild(diffBtn);
          }

          card.appendChild(actions);
        }

        row.appendChild(card);
      }

      if (turn.streaming) {
        const indicator = document.createElement("div");
        indicator.className = "streaming-indicator";
        indicator.textContent = parsed.hasDraft || parsed.commentary ? "生成中…" : "正在思考…";
        row.appendChild(indicator);
      }

      els.chatFeed.appendChild(row);
    }

    els.chatFeed.scrollTop = els.chatFeed.scrollHeight;
  }

  function updateStreamingControls() {
    const busy = state.isStreaming || state.isSending;
    els.sendBtn.hidden = busy;
    els.stopBtn.hidden = !busy;
    els.polishChips.forEach(chip => {
      chip.disabled = busy;
    });
    els.discussChips.forEach(chip => {
      chip.disabled = busy;
    });
  }

  function buildHistoryForApi() {
    const history = [];
    for (const turn of state.turns) {
      if (turn.streaming || turn.error) {
        continue;
      }
      if (turn.role === "user") {
        history.push({ role: "user", content: turn.content });
      } else if (turn.role === "assistant" && turn.rawText) {
        history.push({ role: "assistant", content: turn.rawText });
      }
    }
    return history.slice(-14);
  }

  function findPreviousDraftBaseline() {
    for (let i = state.turns.length - 1; i >= 0; i -= 1) {
      const turn = state.turns[i];
      if (turn.role === "assistant" && !turn.error && turn.rawText) {
        const parsed = core.parseAssistantReply(turn.rawText, {
          isStreaming: false,
          mode: turn.mode || "draft"
        });
        if (parsed.hasDraft) {
          return parsed.draftBody;
        }
      }
    }
    return "";
  }

  function ensureStreamPort() {
    if (streamPort) {
      return streamPort;
    }

    streamPort = extensionApi.runtime.connect({ name: "compose-ai-stream" });
    streamPort.onDisconnect.addListener(() => {
      streamPort = null;
      if (state.isStreaming || state.activeRequestId) {
        const activeTurn = state.turns.find(t => t.requestId === state.activeRequestId);
        if (activeTurn) {
          activeTurn.streaming = false;
          if (!activeTurn.rawText) {
            activeTurn.error = "与背景服务连接已断开，请重试";
          } else {
            showToast("连接已断开，已保留已生成内容");
          }
        }
        state.isStreaming = false;
        state.isSending = false;
        state.activeRequestId = "";
        updateStreamingControls();
        renderChatFeed();
      }
    });

    streamPort.onMessage.addListener(message => {
      if (!message || typeof message !== "object") {
        return;
      }

      if (message.type === "command") {
        handleExternalCommand(message.payload);
        return;
      }

      if (message.type === "selection") {
        state.selectionText = String(message.selectionText || "").trim();
        renderContextBar();
        return;
      }

      const activeTurn = state.turns.find(t => t.requestId === message.requestId);
      if (!activeTurn) {
        return;
      }

      if (message.type === "delta") {
        activeTurn.rawText += message.delta || "";
        renderChatFeed();
        return;
      }

      if (message.type === "done") {
        activeTurn.rawText = message.fullText || activeTurn.rawText;
        activeTurn.streaming = false;
        state.isStreaming = false;
        state.activeRequestId = "";
        updateStreamingControls();
        renderChatFeed();
        return;
      }

      if (message.type === "error") {
        activeTurn.streaming = false;
        if (message.aborted && activeTurn.rawText) {
          showToast("已停止生成");
        } else {
          activeTurn.error = message.error || "生成失败";
        }
        state.isStreaming = false;
        state.activeRequestId = "";
        updateStreamingControls();
        renderChatFeed();
      }
    });

    return streamPort;
  }

  function registerStreamPort() {
    const port = ensureStreamPort();
    try {
      port.postMessage({
        type: "register",
        winId: state.winId,
        tabId: state.tabId
      });
    } catch {}
  }

  async function sendInstruction(options = {}) {
    if (state.isStreaming || state.isSending) {
      return;
    }

    if (!state.aiSettings?.resolved?.ok) {
      showToast(state.aiSettings?.resolved?.error || "请先在扩展设置中配置 AI 模型");
      return;
    }

    const mode = options.mode || state.mode;
    const displayText = String(options.displayText || options.instruction || "").trim();
    const rawInstruction = String(options.instruction || "").trim();
    if (!rawInstruction) {
      return;
    }

    state.isSending = true;
    updateStreamingControls();

    let editorState;
    try {
      editorState = await readCurrentEditorState();
    } catch {
      editorState = {
        selectionText: state.selectionText || "",
        draftText: "",
        fullText: "",
        isPlainText: Boolean(state.compose?.isPlainText),
        subject: state.compose?.subject || ""
      };
    }

    if (state.isStreaming) {
      state.isSending = false;
      updateStreamingControls();
      return;
    }

    const selectionText = String(options.selectionText ?? editorState.selectionText ?? "").trim();
    const draftText = String(editorState.draftText || "").trim();

    if (mode === "polish" && !selectionText && !draftText && state.turns.length === 0) {
      state.isSending = false;
      updateStreamingControls();
      showToast("请先在编辑区输入草稿或选中需要润色的文字");
      return;
    }

    const targetSelection = mode === "polish" && Boolean(selectionText);
    const baselineText = targetSelection
      ? selectionText
      : mode === "polish"
        ? draftText
        : findPreviousDraftBaseline();

    const history = buildHistoryForApi();
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const userTurn = {
      role: "user",
      content: rawInstruction,
      displayText
    };
    const assistantTurn = {
      role: "assistant",
      requestId,
      mode,
      rawText: "",
      streaming: true,
      error: "",
      targetSelection,
      baselineText,
      showDiff: Boolean(targetSelection || (mode === "polish" && draftText))
    };

    state.turns.push(userTurn, assistantTurn);
    state.isSending = false;
    state.isStreaming = true;
    state.activeRequestId = requestId;
    updateStreamingControls();
    renderChatFeed();

    const startPayload = {
      type: "start",
      requestId,
      mode,
      language: state.language,
      tone: state.tone,
      length: state.length,
      overrideModel: state.selectedModel || "",
      history,
      userInstruction: rawInstruction,
      context: {
        compose: {
          ...(state.compose || {}),
          subject: editorState.subject || state.compose?.subject || ""
        },
        includeOriginal: state.includeOriginal,
        originalMessage: state.originalMessage,
        includeThread: state.includeThread,
        threadMessages: state.threadMessages,
        selectedNotes: getSelectedNoteObjects(),
        selectionText,
        draftText
      }
    };

    try {
      const port = ensureStreamPort();
      port.postMessage(startPayload);
    } catch {
      streamPort = null;
      try {
        registerStreamPort();
        const freshPort = ensureStreamPort();
        freshPort.postMessage(startPayload);
      } catch (retryError) {
        assistantTurn.streaming = false;
        assistantTurn.error = retryError?.message || "连接背景服务失败，请重试";
        state.isStreaming = false;
        state.activeRequestId = "";
        updateStreamingControls();
        renderChatFeed();
      }
    }
  }

  function handleExternalCommand(payload) {
    if (!payload) {
      return;
    }

    if (payload.preset === "refresh_context") {
      state.turns = [];
      loadContext({ preserveChat: false });
      return;
    }

    if (payload.selectionText) {
      state.selectionText = String(payload.selectionText).trim();
      renderContextBar();
    }

    if (payload.mode) {
      setMode(payload.mode);
    }

    if (payload.preset === "focus_draft" || payload.preset === "focus_discuss") {
      els.promptInput.focus();
      return;
    }

    if (payload.preset === "discuss_selection") {
      const target = payload.selectionText || state.selectionText;
      if (target) {
        sendInstruction({
          mode: "discuss",
          displayText: `讨论选中内容（${target.length} 字）`,
          instruction: "请结合邮件上下文分析我当前选中的这段文字，指出表达是否恰当以及可以如何改进，暂不生成完整回信。",
          selectionText: target
        });
      } else {
        els.promptInput.focus();
      }
      return;
    }

    const polishSpec = POLISH_PROMPTS[payload.preset];
    if (polishSpec) {
      sendInstruction({
        mode: "polish",
        displayText: polishSpec.label,
        instruction: polishSpec.instruction,
        selectionText: payload.selectionText || undefined
      });
    }
  }

  // Event bindings
  els.modeButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      setMode(btn.dataset.mode);
    });
  });

  els.modelSelect.addEventListener("change", () => {
    state.selectedModel = els.modelSelect.value;
    showToast(`已切换模型：${state.selectedModel}`);
  });

  els.newChatBtn.addEventListener("click", () => {
    if (state.isStreaming && streamPort) {
      streamPort.postMessage({ type: "abort" });
    }
    state.isStreaming = false;
    state.activeRequestId = "";
    state.turns = [];
    updateStreamingControls();
    renderChatFeed();
    els.promptInput.focus();
  });

  els.closeSidebarBtn.addEventListener("click", () => {
    if (state.winId && extensionApi.composeAssistant?.closeSidebar) {
      extensionApi.composeAssistant.closeSidebar(state.winId).catch(() => {});
    }
  });

  els.openOptionsBtn.addEventListener("click", () => {
    extensionApi.runtime.sendMessage({ action: "composeOpenOptions" }).catch(() => {});
  });

  els.toggleOriginalBtn.addEventListener("click", () => {
    state.includeOriginal = !state.includeOriginal;
    renderContextBar();
  });

  els.previewOriginalBtn.addEventListener("click", () => {
    els.notesDrawer.hidden = true;
    els.notesPickerBtn.setAttribute("aria-expanded", "false");
    els.originalPreview.hidden = !els.originalPreview.hidden;
  });

  els.closeOriginalPreviewBtn.addEventListener("click", () => {
    els.originalPreview.hidden = true;
  });

  els.toggleThreadBtn.addEventListener("click", () => {
    toggleThreadHistory();
  });

  els.notesPickerBtn.addEventListener("click", () => {
    const nextOpen = els.notesDrawer.hidden;
    els.originalPreview.hidden = true;
    els.notesDrawer.hidden = !nextOpen;
    els.notesPickerBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    if (nextOpen) {
      refreshAllNotes(els.notesSearchInput.value.trim());
      els.notesSearchInput.focus();
    }
  });

  els.closeNotesDrawerBtn.addEventListener("click", () => {
    els.notesDrawer.hidden = true;
    els.notesPickerBtn.setAttribute("aria-expanded", "false");
  });

  els.selectRelatedNotesBtn.addEventListener("click", () => {
    for (const note of state.relatedNotes) {
      state.selectedNoteIds.add(note.id);
    }
    renderContextBar();
    renderNotesDrawerList();
  });

  els.clearNotesBtn.addEventListener("click", () => {
    state.selectedNoteIds.clear();
    renderContextBar();
    renderNotesDrawerList();
  });

  let notesSearchTimer = null;
  els.notesSearchInput.addEventListener("input", () => {
    if (notesSearchTimer !== null) {
      clearTimeout(notesSearchTimer);
    }
    notesSearchTimer = setTimeout(() => {
      refreshAllNotes(els.notesSearchInput.value.trim());
    }, 180);
  });

  els.selectionPillBtn.addEventListener("click", () => {
    setMode("polish");
    els.promptInput.focus();
  });

  els.languageSelect.addEventListener("change", () => {
    state.language = els.languageSelect.value;
  });

  els.toneSelect.addEventListener("change", () => {
    state.tone = els.toneSelect.value;
  });

  els.lengthSelect.addEventListener("change", () => {
    state.length = els.lengthSelect.value;
  });

  els.polishChips.forEach(chip => {
    chip.addEventListener("click", () => {
      const spec = POLISH_PROMPTS[chip.dataset.polish];
      if (!spec) {
        return;
      }
      sendInstruction({
        mode: "polish",
        displayText: spec.label,
        instruction: spec.instruction
      });
    });
  });

  els.discussChips.forEach(chip => {
    chip.addEventListener("click", () => {
      const spec = DISCUSS_PROMPTS[chip.dataset.discuss];
      if (!spec) {
        return;
      }
      sendInstruction({
        mode: "discuss",
        displayText: spec.label,
        instruction: spec.instruction
      });
    });
  });

  els.promptInput.addEventListener("input", autoResizeInput);
  els.promptInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      const text = els.promptInput.value.trim();
      if (!text || state.isStreaming) {
        return;
      }
      els.promptInput.value = "";
      autoResizeInput();
      sendInstruction({
        mode: state.mode,
        displayText: text,
        instruction: text
      });
    }
  });

  els.sendBtn.addEventListener("click", () => {
    const text = els.promptInput.value.trim();
    if (!text || state.isStreaming) {
      return;
    }
    els.promptInput.value = "";
    autoResizeInput();
    sendInstruction({
      mode: state.mode,
      displayText: text,
      instruction: text
    });
  });

  els.stopBtn.addEventListener("click", () => {
    if (streamPort) {
      streamPort.postMessage({ type: "abort" });
    }
  });

  // React to live settings updates from Options tab
  if (extensionApi.storage?.onChanged) {
    extensionApi.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") {
        return;
      }
      if (changes.provider || changes.apiUrl || changes.apiKey || changes.model || changes.composeModel) {
        loadContext({ preserveChat: true }).catch(() => {});
      }
    });
  }

  // Boot
  renderChatFeed();
  ensureStreamPort();
  loadContext({ preserveChat: false }).catch(error => {
    showToast(error?.message || "初始化失败");
  });
})();
