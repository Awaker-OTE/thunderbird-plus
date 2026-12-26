var { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
var { ExtensionParent } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionParent.sys.mjs"
);
var { ExtensionUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionUtils.sys.mjs"
);

const { ExtensionError } = ExtensionUtils;

const COMPOSE_WINDOW_URL =
  "chrome://messenger/content/messengercompose/messengercompose.xhtml";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const PREF_SIDEBAR_OPEN = "extensions.thunderbird-plus.composeSidebarOpen";
const PREF_SIDEBAR_WIDTH = "extensions.thunderbird-plus.composeSidebarWidth";
const DEFAULT_SIDEBAR_WIDTH = 368;
const MIN_SIDEBAR_WIDTH = 280;
const MAX_SIDEBAR_WIDTH = 640;

const TRAILING_SELECTOR =
  ".moz-cite-prefix, blockquote[type='cite'], .moz-forward-container, .moz-signature";

function resolveTopLevelTrailingAnchor(body) {
  if (!body) {
    return null;
  }
  const raw = body.querySelector(TRAILING_SELECTOR);
  if (!raw) {
    return null;
  }
  let node = raw;
  while (node && node.parentNode && node.parentNode !== body) {
    node = node.parentNode;
  }
  return node && node.parentNode === body ? node : null;
}

function clampWidth(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_SIDEBAR_WIDTH;
  }
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(numeric)));
}

function getBoolPref(name, fallback = false) {
  try {
    return Services.prefs.getBoolPref(name, fallback);
  } catch {
    return fallback;
  }
}

function setBoolPref(name, value) {
  try {
    Services.prefs.setBoolPref(name, Boolean(value));
  } catch {}
}

function getIntPref(name, fallback = DEFAULT_SIDEBAR_WIDTH) {
  try {
    return clampWidth(Services.prefs.getIntPref(name, fallback));
  } catch {
    return fallback;
  }
}

function setIntPref(name, value) {
  try {
    Services.prefs.setIntPref(name, clampWidth(value));
  } catch {}
}

function escapeHtmlText(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plainTextToSafeHtml(text) {
  const normalized = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    return "";
  }
  return normalized
    .split(/\n{2,}/)
    .map(paragraph => {
      const lines = paragraph.split("\n").map(line => escapeHtmlText(line));
      return `<p>${lines.join("<br>")}</p>`;
    })
    .join("");
}

function findPlainTrailingOffset(plainText) {
  const normalized = String(plainText || "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let offset = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const isTrailing =
      line === "-- " ||
      trimmed === "--" ||
      /^在\s*\d{4}[/-]\d{1,2}[/-]\d{1,2}.*写道[:：]\s*$/u.test(trimmed) ||
      /^On\s+.+wrote:\s*$/i.test(trimmed) ||
      /^-{4,}\s*(?:Forwarded Message|Original Message|转发的消息|原始邮件)/i.test(trimmed) ||
      /^_{5,}\s*$/.test(trimmed) ||
      /^>\s?/.test(line);

    if (isTrailing) {
      return offset;
    }
    offset += line.length + 1;
  }

  return -1;
}

function buildAssistantUrl(extension, winId, tabId) {
  const queryParts = [`winId=${encodeURIComponent(String(winId || ""))}`];
  if (tabId !== null && tabId !== undefined && Number.isFinite(Number(tabId))) {
    queryParts.push(`tabId=${encodeURIComponent(String(tabId))}`);
  }
  return extension.baseURI.resolve(`compose/assistant.html?${queryParts.join("&")}`);
}

var composeAssistant = class extends ExtensionCommon.ExtensionAPI {
  constructor(extension) {
    super(extension);
    this._windowRegistry = new Map();
    this._commandListeners = new Set();
    this._selectionListeners = new Set();
    this._windowCounter = 0;
    this._initialized = false;
    this._windowListener = null;
    this._pendingLoadListeners = new Set();
  }

  onShutdown() {
    this._initialized = false;
    if (this._windowListener) {
      try {
        Services.wm.removeListener(this._windowListener);
      } catch {}
      this._windowListener = null;
    }
    for (const cleanup of this._pendingLoadListeners) {
      try {
        cleanup();
      } catch {}
    }
    this._pendingLoadListeners.clear();
    for (const entry of [...this._windowRegistry.values()]) {
      this._teardownWindow(entry);
    }
    this._windowRegistry.clear();
    this._commandListeners.clear();
    this._selectionListeners.clear();
  }

  _emitSidebarCommand(detail) {
    for (const fire of this._commandListeners) {
      try {
        fire.async(detail);
      } catch {}
    }
  }

  _emitSelectionChanged(detail) {
    for (const fire of this._selectionListeners) {
      try {
        fire.async(detail);
      } catch {}
    }
  }

  _resolveTabId(domWindow) {
    const extension = this.extension;
    if (!extension) {
      return null;
    }

    try {
      const tabWrapper = extension.tabManager?.getWrapper?.(domWindow);
      if (tabWrapper && Number.isFinite(tabWrapper.id)) {
        return tabWrapper.id;
      }
    } catch {}

    try {
      const winWrapper = extension.windowManager?.getWrapper?.(domWindow);
      const activeTabId = winWrapper?.activeTab?.id;
      if (Number.isFinite(activeTabId)) {
        return activeTabId;
      }
    } catch {}

    return null;
  }

  _findEntryByTabId(tabId) {
    if (tabId === null || tabId === undefined) {
      return null;
    }
    for (const entry of this._windowRegistry.values()) {
      const currentTabId = entry.tabId ?? this._resolveTabId(entry.window);
      if (currentTabId !== null) {
        entry.tabId = currentTabId;
      }
      if (Number(currentTabId) === Number(tabId)) {
        return entry;
      }
    }
    return null;
  }

  _findEntryByWinId(winId) {
    if (!winId) {
      return null;
    }
    return this._windowRegistry.get(String(winId)) || null;
  }

  _ensureComposeStyles(doc) {
    const existing = doc.getElementById("tbp-compose-ai-style");
    if (existing) {
      return;
    }

    const style = doc.createElementNS(XHTML_NS, "style");
    style.id = "tbp-compose-ai-style";
    style.textContent = `
      #composeContentBox.tbp-ai-sidebar-open {
        grid-template:
          "contacts contacts-splitter headers ai-splitter ai-sidebar" minmax(auto, var(--headersSplitter-height))
          "contacts contacts-splitter format-toolbar ai-splitter ai-sidebar" min-content
          "contacts contacts-splitter headers-splitter ai-splitter ai-sidebar" min-content
          "contacts contacts-splitter message ai-splitter ai-sidebar" minmax(33%, 1fr)
          "contacts contacts-splitter attachment-splitter ai-splitter ai-sidebar" min-content
          "contacts contacts-splitter attachment-area ai-splitter ai-sidebar" min-content
          / minmax(auto, var(--contactsSplitter-width)) min-content minmax(280px, 1fr) 5px var(--tbp-ai-sidebar-width, 368px) !important;
      }

      #tbp-ai-splitter {
        grid-area: ai-splitter;
        display: none;
        width: 5px;
        cursor: col-resize;
        background: transparent;
        position: relative;
        user-select: none;
        transition: background-color 120ms ease;
      }

      #tbp-ai-splitter::after {
        content: "";
        position: absolute;
        top: 0;
        bottom: 0;
        left: 2px;
        width: 1px;
        background: rgba(128, 128, 128, 0.24);
      }

      #tbp-ai-splitter:hover,
      #tbp-ai-splitter.dragging {
        background: rgba(59, 130, 246, 0.22);
      }

      #composeContentBox.tbp-ai-sidebar-open #tbp-ai-splitter {
        display: block;
      }

      #tbp-ai-sidebar {
        grid-area: ai-sidebar;
        display: none;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        position: relative;
        overflow: hidden;
        background: #eef1f6;
      }

      @media (prefers-color-scheme: dark) {
        #tbp-ai-sidebar {
          background: #14171c;
        }
      }

      #composeContentBox.tbp-ai-sidebar-open #tbp-ai-sidebar {
        display: flex;
      }

      #tbp-ai-sidebar browser {
        flex: 1 1 auto;
        width: 100%;
        height: 100%;
        min-width: 0;
        min-height: 0;
        border: 0;
      }

      #tbp-ai-drag-shield {
        display: none;
        position: absolute;
        inset: 0;
        z-index: 999;
        cursor: col-resize;
      }

      #tbp-ai-sidebar.resizing #tbp-ai-drag-shield {
        display: block;
      }

      #tbp-compose-ai-control {
        display: inline-flex !important;
        align-items: center !important;
        margin-inline: 2px 6px !important;
        border-radius: 6px !important;
        background: transparent !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        flex-shrink: 0 !important;
      }

      #tbp-compose-ai-control.tbp-active {
        background: rgba(59, 130, 246, 0.14) !important;
      }

      @media (prefers-color-scheme: dark) {
        #tbp-compose-ai-control.tbp-active {
          background: rgba(96, 165, 250, 0.22) !important;
        }
      }

      #tbp-compose-ai-toggle,
      #tbp-compose-ai-menu-btn {
        appearance: none !important;
        -moz-appearance: none !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 26px !important;
        min-height: 26px !important;
        min-width: 0 !important;
        margin: 0 !important;
        border: 0 !important;
        box-shadow: none !important;
        background: transparent !important;
        color: inherit !important;
        font: 12.5px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        transition: background-color 120ms ease !important;
      }

      #tbp-compose-ai-toggle {
        gap: 5px !important;
        padding: 0 6px 0 7px !important;
        border-radius: 6px 0 0 6px !important;
      }

      #tbp-compose-ai-menu-btn {
        width: 20px !important;
        padding: 0 !important;
        border-radius: 0 6px 6px 0 !important;
      }

      #tbp-compose-ai-toggle:hover,
      #tbp-compose-ai-menu-btn:hover {
        background: rgba(128, 128, 128, 0.15) !important;
      }

      #tbp-compose-ai-toggle:active,
      #tbp-compose-ai-menu-btn:active {
        background: rgba(128, 128, 128, 0.24) !important;
      }

      .tbp-ai-badge-icon {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 16px !important;
        height: 16px !important;
        border-radius: 4px !important;
        background: linear-gradient(135deg, #4f46e5, #2563eb) !important;
        color: #ffffff !important;
        font-size: 9px !important;
        font-weight: 800 !important;
        letter-spacing: -0.04em !important;
        flex-shrink: 0 !important;
      }
    `;
    (doc.head || doc.documentElement).appendChild(style);
  }

  _ensureSidebarBrowser(entry) {
    if (entry.browser && entry.browser.isConnected) {
      return entry.browser;
    }

    const extension = this.extension;
    if (!extension) {
      throw new ExtensionError("扩展尚未初始化");
    }

    const { window: domWindow, sidebarEl, winId } = entry;
    const doc = domWindow.document;
    const tabId = entry.tabId ?? this._resolveTabId(domWindow);
    if (tabId !== null) {
      entry.tabId = tabId;
    }

    const browser = doc.createXULElement("browser");
    browser.setAttribute("id", "tbp-ai-sidebar-browser");
    browser.setAttribute("type", "content");
    browser.setAttribute("disableglobalhistory", "true");
    browser.setAttribute("messagemanagergroup", "webext-browsers");
    browser.setAttribute("webextension-view-type", "sidebar");
    browser.setAttribute("tooltip", "aHTMLTooltip");
    browser.setAttribute("context", "browserContext");
    browser.setAttribute("autocompletepopup", "PopupAutoComplete");
    browser.setAttribute("selectmenulist", "ContentSelectDropdown");
    browser.setAttribute("constrainpopups", "false");
    browser.toggleAttribute("nodefaultsrc", true);
    browser.setAttribute("maychangeremoteness", "true");
    browser.setAttribute("flex", "1");

    if (extension.policy?.browsingContextGroupId) {
      browser.setAttribute(
        "initialBrowsingContextGroupId",
        String(extension.policy.browsingContextGroupId)
      );
    }

    if (extension.remote) {
      browser.toggleAttribute("remote", true);
      browser.setAttribute("remoteType", extension.remoteType);
    }

    const assistantUrl = buildAssistantUrl(extension, winId, entry.tabId);
    let pageLoaded = false;

    const registerExtensionBrowser = () => {
      try {
        ExtensionParent.apiManager.emit("extension-browser-inserted", browser);
      } catch (error) {
        console.error("composeAssistant: extension-browser-inserted error", error);
      }
    };

    const loadAssistantPage = () => {
      if (pageLoaded) {
        return;
      }
      pageLoaded = true;
      registerExtensionBrowser();
      try {
        browser.fixupAndLoadURIString(assistantUrl, {
          triggeringPrincipal: extension.principal
        });
      } catch {
        browser.setAttribute("src", assistantUrl);
      }
    };

    browser.addEventListener("DidChangeBrowserRemoteness", registerExtensionBrowser);

    if (extension.remote) {
      browser.addEventListener("XULFrameLoaderCreated", loadAssistantPage, { once: true });
    }

    sidebarEl.appendChild(browser);

    if (extension.remote) {
      if (browser.frameLoader) {
        domWindow.setTimeout(loadAssistantPage, 0);
      }
    } else {
      try {
        void browser.contentWindow;
      } catch {}
      domWindow.setTimeout(loadAssistantPage, 0);
    }

    entry.browser = browser;
    return browser;
  }

  _setSidebarOpen(entry, open, options = {}) {
    const { persist = true, command = null } = options;
    const composeBox = entry.window.document.getElementById("composeContentBox");
    if (!composeBox) {
      return;
    }

    const shouldOpen = Boolean(open);
    entry.isOpen = shouldOpen;
    composeBox.style.setProperty("--tbp-ai-sidebar-width", `${entry.width}px`);

    if (shouldOpen) {
      // Make sidebar visible BEFORE appending <browser> so Gecko creates its frameLoader immediately.
      composeBox.classList.add("tbp-ai-sidebar-open");
      this._ensureSidebarBrowser(entry);
    } else {
      composeBox.classList.remove("tbp-ai-sidebar-open");
    }

    entry.controlEl?.classList.toggle("tbp-active", shouldOpen);
    entry.toggleBtn?.setAttribute("aria-pressed", shouldOpen ? "true" : "false");

    if (persist) {
      setBoolPref(PREF_SIDEBAR_OPEN, shouldOpen);
    }

    if (shouldOpen && command) {
      const currentTabId = entry.tabId ?? this._resolveTabId(entry.window);
      if (currentTabId !== null) {
        entry.tabId = currentTabId;
      }
      this._emitSidebarCommand({
        winId: entry.winId,
        tabId: entry.tabId,
        payload: command
      });
    }
  }

  _getSelectionSnapshot(entry) {
    try {
      const editor = entry.window.GetCurrentEditor?.();
      const selection = editor?.selection;
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return "";
      }
      const text = String(selection.toString() || "").trim();
      if (text) {
        entry.lastSelectionRange = selection.getRangeAt(0).cloneRange();
      }
      return text;
    } catch {
      return "";
    }
  }

  _readDraftAndFullText(domWindow) {
    const editor = domWindow.GetCurrentEditor?.();
    const isHtml = Boolean(domWindow.IsHTMLEditor?.());
    const subject = domWindow.document.getElementById("msgSubject")?.value || "";

    if (!editor) {
      return {
        selectionText: "",
        draftText: "",
        fullText: "",
        isPlainText: !isHtml,
        subject
      };
    }

    const selectionText = String(editor.selection?.toString?.() || "").trim();

    if (!isHtml) {
      let fullPlain = "";
      try {
        fullPlain = String(editor.outputToString("text/plain", 0) || "");
      } catch {
        fullPlain = String(editor.document?.body?.innerText || "");
      }
      const splitAt = findPlainTrailingOffset(fullPlain);
      const draftText = splitAt === -1
        ? fullPlain.trim()
        : fullPlain.slice(0, splitAt).trim();

      return {
        selectionText,
        draftText,
        fullText: fullPlain.trim(),
        isPlainText: true,
        subject
      };
    }

    const body = editor.document?.body;
    if (!body) {
      return {
        selectionText,
        draftText: "",
        fullText: "",
        isPlainText: false,
        subject
      };
    }

    const trailingAnchor = resolveTopLevelTrailingAnchor(body);
    let draftText = "";
    if (trailingAnchor) {
      try {
        const range = editor.document.createRange();
        range.setStart(body, 0);
        range.setEndBefore(trailingAnchor);
        const container = editor.document.createElement("div");
        container.appendChild(range.cloneContents());
        draftText = String(container.innerText || container.textContent || "").trim();
      } catch {
        draftText = "";
      }
    } else {
      draftText = String(body.innerText || body.textContent || "").trim();
    }

    const fullText = String(body.innerText || body.textContent || "").trim();
    return {
      selectionText,
      draftText,
      fullText,
      isPlainText: false,
      subject
    };
  }

  _applyToComposeEditor(entry, payload = {}) {
    const { window: domWindow } = entry;
    const mode = String(payload.mode || "insert_cursor");
    const text = String(payload.text || "").replace(/\r\n?/g, "\n").trim();
    if (!text) {
      throw new ExtensionError("待写入内容为空");
    }

    if (mode === "apply_subject") {
      const subjectInput = domWindow.document.getElementById("msgSubject");
      if (!subjectInput) {
        throw new ExtensionError("未找到邮件主题输入框");
      }
      subjectInput.value = text;
      subjectInput.dispatchEvent(new domWindow.Event("input", { bubbles: true }));
      subjectInput.dispatchEvent(new domWindow.Event("change", { bubbles: true }));
      try {
        domWindow.gContentChanged = true;
      } catch {}
      return { applied: true, mode };
    }

    const editor = domWindow.GetCurrentEditor?.();
    if (!editor) {
      throw new ExtensionError("无法获取当前编辑器实例");
    }

    const isHtml = Boolean(domWindow.IsHTMLEditor?.());
    const htmlEditor = isHtml ? editor.QueryInterface(Ci.nsIHTMLEditor) : null;
    const plainEditor = !isHtml ? editor.QueryInterface(Ci.nsIPlaintextEditor) : null;

    const editorEl = domWindow.document.getElementById("messageEditor");
    try {
      editorEl?.focus?.();
    } catch {}

    const insertPayload = contentText => {
      if (htmlEditor) {
        htmlEditor.insertHTML(plainTextToSafeHtml(contentText));
      } else if (plainEditor) {
        plainEditor.insertText(contentText);
      } else {
        throw new ExtensionError("当前编辑器不支持写入操作");
      }
    };

    let fallbackToCursor = false;

    if (mode === "insert_cursor") {
      insertPayload(text);
    } else if (mode === "replace_selection") {
      const selection = editor.selection;
      let hasActiveSelection = Boolean(selection && selection.rangeCount > 0 && !selection.isCollapsed);

      if (!hasActiveSelection && entry.lastSelectionRange) {
        try {
          const cached = entry.lastSelectionRange;
          if (
            !cached.collapsed &&
            editor.document?.contains?.(cached.startContainer) &&
            editor.document?.contains?.(cached.endContainer)
          ) {
            selection.removeAllRanges();
            selection.addRange(cached.cloneRange());
            hasActiveSelection = !selection.isCollapsed;
          }
        } catch {}
      }

      if (!hasActiveSelection) {
        fallbackToCursor = true;
      }
      insertPayload(text);
      entry.lastSelectionRange = null;
    } else if (mode === "replace_draft") {
      editor.beginTransaction();
      try {
        if (htmlEditor) {
          const body = editor.document.body;
          const trailingAnchor = resolveTopLevelTrailingAnchor(body);
          const range = editor.document.createRange();
          if (trailingAnchor) {
            range.setStart(body, 0);
            range.setEndBefore(trailingAnchor);
          } else {
            range.selectNodeContents(body);
          }
          editor.selection.removeAllRanges();
          editor.selection.addRange(range);
          const html = plainTextToSafeHtml(text);
          htmlEditor.insertHTML(trailingAnchor ? `${html}<p><br></p>` : html);
        } else if (plainEditor) {
          const fullPlain = String(editor.outputToString("text/plain", 0) || "");
          const splitAt = findPlainTrailingOffset(fullPlain);
          if (splitAt === -1) {
            editor.selectAll();
            plainEditor.insertText(text);
          } else {
            const trailing = fullPlain.slice(splitAt).replace(/^\n+/, "");
            editor.selectAll();
            plainEditor.insertText(`${text}\n\n${trailing}`);
          }
        }
      } finally {
        editor.endTransaction();
      }
    } else {
      throw new ExtensionError(`未知写入模式: ${mode}`);
    }

    try {
      domWindow.gContentChanged = true;
      if (domWindow.gMsgCompose) {
        domWindow.gMsgCompose.bodyModified = true;
      }
    } catch {}

    return { applied: true, mode, fallbackToCursor };
  }

  _createToolbarControl(entry) {
    const { window: domWindow } = entry;
    const doc = domWindow.document;

    doc.getElementById("tbp-compose-ai-control")?.remove();
    doc.getElementById("tbp-compose-ai-menupopup")?.remove();

    const control = doc.createElementNS(XHTML_NS, "div");
    control.id = "tbp-compose-ai-control";

    const toggleBtn = doc.createElementNS(XHTML_NS, "button");
    toggleBtn.id = "tbp-compose-ai-toggle";
    toggleBtn.type = "button";
    toggleBtn.title = "展开或收起 AI 写信助手";
    toggleBtn.setAttribute("aria-pressed", entry.isOpen ? "true" : "false");

    const badge = doc.createElementNS(XHTML_NS, "span");
    badge.className = "tbp-ai-badge-icon";
    badge.textContent = "AI";
    const label = doc.createElementNS(XHTML_NS, "span");
    label.textContent = "AI 写信";
    toggleBtn.appendChild(badge);
    toggleBtn.appendChild(label);

    const menuBtn = doc.createElementNS(XHTML_NS, "button");
    menuBtn.id = "tbp-compose-ai-menu-btn";
    menuBtn.type = "button";
    menuBtn.title = "选择写信模式";
    menuBtn.setAttribute("aria-haspopup", "menu");

    const chevronSvg = doc.createElementNS(SVG_NS, "svg");
    chevronSvg.setAttribute("width", "10");
    chevronSvg.setAttribute("height", "10");
    chevronSvg.setAttribute("viewBox", "0 0 12 12");
    chevronSvg.setAttribute("aria-hidden", "true");
    const chevronPath = doc.createElementNS(SVG_NS, "path");
    chevronPath.setAttribute("d", "M2.5 4.25 6 7.75l3.5-3.5");
    chevronPath.setAttribute("fill", "none");
    chevronPath.setAttribute("stroke", "currentColor");
    chevronPath.setAttribute("stroke-width", "1.6");
    chevronPath.setAttribute("stroke-linecap", "round");
    chevronPath.setAttribute("stroke-linejoin", "round");
    chevronSvg.appendChild(chevronPath);
    menuBtn.appendChild(chevronSvg);

    control.appendChild(toggleBtn);
    control.appendChild(menuBtn);
    control.classList.toggle("tbp-active", Boolean(entry.isOpen));

    const popup = doc.createXULElement("menupopup");
    popup.id = "tbp-compose-ai-menupopup";

    const items = [
      { id: "tbp-ai-menu-draft", label: "智能起草", mode: "draft", preset: "focus_draft" },
      { id: "tbp-ai-menu-polish", label: "智能润色", mode: "polish", preset: "polish" },
      { id: "tbp-ai-menu-discuss", label: "讨论原信", mode: "discuss", preset: "focus_discuss" }
    ];

    for (const item of items) {
      const menuitem = doc.createXULElement("menuitem");
      menuitem.id = item.id;
      menuitem.setAttribute("label", item.label);
      menuitem.addEventListener("command", () => {
        const selectionText = this._getSelectionSnapshot(entry);
        this._setSidebarOpen(entry, true, {
          persist: true,
          command: {
            source: "toolbar_menu",
            mode: item.mode,
            preset: item.preset,
            selectionText,
            timestamp: Date.now()
          }
        });
      });
      popup.appendChild(menuitem);
    }

    const popupset = doc.getElementById("mainPopupSet") || doc.documentElement;
    popupset.appendChild(popup);

    toggleBtn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      try {
        this._setSidebarOpen(entry, !entry.isOpen, { persist: true });
      } catch (error) {
        console.error("composeAssistant: toggle sidebar failed", error);
      }
    });

    menuBtn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      try {
        popup.openPopup(control, "after_start", 0, 2, false, false, event);
      } catch (error) {
        console.error("composeAssistant: open dropdown failed", error);
        try {
          this._setSidebarOpen(entry, true, { persist: true });
        } catch {}
      }
    });

    const formatToolbar = doc.getElementById("FormatToolbar");
    const formatToolbox = doc.getElementById("FormatToolbox");
    const composeToolbar = doc.getElementById("composeToolbar2");
    const isPlainText = domWindow.IsHTMLEditor ? !domWindow.IsHTMLEditor() : false;
    const formatVisible =
      formatToolbar &&
      !isPlainText &&
      !formatToolbar.collapsed &&
      !formatToolbar.hidden &&
      !formatToolbox?.hidden;

    if (formatVisible) {
      const paragraphSelect = doc.getElementById("ParagraphSelect");
      if (paragraphSelect && paragraphSelect.parentNode === formatToolbar) {
        formatToolbar.insertBefore(control, paragraphSelect);
      } else {
        formatToolbar.insertBefore(control, formatToolbar.firstChild);
      }
    } else if (composeToolbar) {
      const attachButton = doc.getElementById("button-attach");
      if (attachButton && attachButton.parentNode === composeToolbar) {
        composeToolbar.insertBefore(control, attachButton);
      } else {
        composeToolbar.appendChild(control);
      }
    }

    entry.controlEl = control;
    entry.toggleBtn = toggleBtn;
    entry.popupEl = popup;
  }

  _createSidebarNodes(entry) {
    const { window: domWindow } = entry;
    const doc = domWindow.document;
    const composeBox = doc.getElementById("composeContentBox");
    if (!composeBox) {
      return false;
    }

    doc.getElementById("tbp-ai-splitter")?.remove();
    doc.getElementById("tbp-ai-sidebar")?.remove();

    const splitter = doc.createElementNS(XHTML_NS, "div");
    splitter.id = "tbp-ai-splitter";
    splitter.title = "拖动调整 AI 助手宽度";

    const sidebar = doc.createElementNS(XHTML_NS, "div");
    sidebar.id = "tbp-ai-sidebar";

    const dragShield = doc.createElementNS(XHTML_NS, "div");
    dragShield.id = "tbp-ai-drag-shield";
    sidebar.appendChild(dragShield);

    composeBox.appendChild(splitter);
    composeBox.appendChild(sidebar);

    let dragging = false;
    let startX = 0;
    let startWidth = entry.width;

    const onMouseMove = event => {
      if (!dragging) {
        return;
      }
      const delta = startX - event.screenX;
      const nextWidth = clampWidth(startWidth + delta);
      entry.width = nextWidth;
      composeBox.style.setProperty("--tbp-ai-sidebar-width", `${nextWidth}px`);
    };

    const onMouseUp = () => {
      if (!dragging) {
        return;
      }
      dragging = false;
      splitter.classList.remove("dragging");
      sidebar.classList.remove("resizing");
      domWindow.removeEventListener("mousemove", onMouseMove, true);
      domWindow.removeEventListener("mouseup", onMouseUp, true);
      setIntPref(PREF_SIDEBAR_WIDTH, entry.width);
    };

    const onMouseDown = event => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      dragging = true;
      startX = event.screenX;
      startWidth = entry.width;
      splitter.classList.add("dragging");
      sidebar.classList.add("resizing");
      domWindow.addEventListener("mousemove", onMouseMove, true);
      domWindow.addEventListener("mouseup", onMouseUp, true);
    };

    splitter.addEventListener("mousedown", onMouseDown);

    entry.splitterEl = splitter;
    entry.sidebarEl = sidebar;
    entry.cleanupFns.push(() => {
      splitter.removeEventListener("mousedown", onMouseDown);
      domWindow.removeEventListener("mousemove", onMouseMove, true);
      domWindow.removeEventListener("mouseup", onMouseUp, true);
    });
    return true;
  }

  _attachSelectionWatcher(entry) {
    const { window: domWindow } = entry;
    let timer = null;
    let lastEmittedText = "";

    const scheduleNotify = () => {
      if (timer !== null) {
        domWindow.clearTimeout(timer);
      }
      timer = domWindow.setTimeout(() => {
        timer = null;
        const selectionText = this._getSelectionSnapshot(entry);
        if (!entry.isOpen) {
          return;
        }
        if (selectionText === lastEmittedText) {
          return;
        }
        lastEmittedText = selectionText;
        this._emitSelectionChanged({
          winId: entry.winId,
          tabId: entry.tabId ?? this._resolveTabId(domWindow),
          selectionText
        });
      }, 180);
    };

    const bindEditorDoc = () => {
      try {
        const editor = domWindow.GetCurrentEditor?.();
        const editorDoc = editor?.document;
        if (!editorDoc || editorDoc._tbpSelectionBound) {
          return Boolean(editorDoc);
        }
        editorDoc._tbpSelectionBound = true;
        editorDoc.addEventListener("selectionchange", scheduleNotify);
        editorDoc.addEventListener("mouseup", scheduleNotify);
        editorDoc.addEventListener("keyup", scheduleNotify);
        entry.cleanupFns.push(() => {
          try {
            editorDoc.removeEventListener("selectionchange", scheduleNotify);
            editorDoc.removeEventListener("mouseup", scheduleNotify);
            editorDoc.removeEventListener("keyup", scheduleNotify);
            delete editorDoc._tbpSelectionBound;
          } catch {}
        });
        return true;
      } catch {
        return false;
      }
    };

    const onComposeReady = event => {
      bindEditorDoc();
      this._createToolbarControl(entry);
      if (event?.type === "compose-window-reopen" && entry.isOpen) {
        this._emitSidebarCommand({
          winId: entry.winId,
          tabId: entry.tabId ?? this._resolveTabId(domWindow),
          payload: {
            source: "window_reopen",
            preset: "refresh_context",
            timestamp: Date.now()
          }
        });
      }
    };

    domWindow.addEventListener("compose-editor-ready", onComposeReady);
    domWindow.addEventListener("compose-window-reopen", onComposeReady);
    const retryTimer = domWindow.setTimeout(() => {
      bindEditorDoc();
    }, 600);

    entry.cleanupFns.push(() => {
      if (timer !== null) {
        domWindow.clearTimeout(timer);
      }
      domWindow.clearTimeout(retryTimer);
      domWindow.removeEventListener("compose-editor-ready", onComposeReady);
      domWindow.removeEventListener("compose-window-reopen", onComposeReady);
    });
  }

  _teardownWindow(entry) {
    if (!entry || entry.cleanedUp) {
      return;
    }
    entry.cleanedUp = true;
    this._windowRegistry.delete(entry.winId);

    for (const fn of entry.cleanupFns) {
      try {
        fn();
      } catch {}
    }

    try {
      const doc = entry.window.document;
      doc.getElementById("composeContentBox")?.classList.remove("tbp-ai-sidebar-open");
      entry.controlEl?.remove();
      entry.popupEl?.remove();
      entry.splitterEl?.remove();
      entry.sidebarEl?.remove();
      doc.getElementById("tbp-compose-ai-style")?.remove();
    } catch {}
  }

  _setupComposeWindow(domWindow) {
    if (!domWindow || domWindow.closed) {
      return;
    }
    for (const existing of this._windowRegistry.values()) {
      if (existing.window === domWindow) {
        return;
      }
    }

    const doc = domWindow.document;
    if (!doc || !doc.getElementById("composeContentBox")) {
      return;
    }

    this._windowCounter += 1;
    const winId = `cw-${this._windowCounter}`;
    const entry = {
      winId,
      tabId: this._resolveTabId(domWindow),
      window: domWindow,
      width: getIntPref(PREF_SIDEBAR_WIDTH, DEFAULT_SIDEBAR_WIDTH),
      isOpen: false,
      browser: null,
      controlEl: null,
      toggleBtn: null,
      popupEl: null,
      splitterEl: null,
      sidebarEl: null,
      lastSelectionRange: null,
      cleanedUp: false,
      cleanupFns: []
    };

    this._windowRegistry.set(winId, entry);
    this._ensureComposeStyles(doc);
    if (!this._createSidebarNodes(entry)) {
      this._teardownWindow(entry);
      return;
    }
    this._createToolbarControl(entry);
    this._attachSelectionWatcher(entry);

    const onUnload = () => this._teardownWindow(entry);
    domWindow.addEventListener("unload", onUnload, { once: true });
    entry.cleanupFns.push(() => {
      try {
        domWindow.removeEventListener("unload", onUnload);
      } catch {}
    });

    if (getBoolPref(PREF_SIDEBAR_OPEN, false)) {
      domWindow.setTimeout(() => {
        if (!entry.cleanedUp) {
          this._setSidebarOpen(entry, true, { persist: false });
        }
      }, 120);
    }
  }

  getAPI(context) {
    const self = this;

    return {
      composeAssistant: {
        async init() {
          if (self._initialized) {
            return;
          }
          self._initialized = true;

          self._windowListener = {
            onOpenWindow(xulWindow) {
              const domWindow = xulWindow
                .QueryInterface(Ci.nsIInterfaceRequestor)
                .getInterface(Ci.nsIDOMWindow);

              const onLoad = () => {
                self._pendingLoadListeners.delete(removePending);
                if (!self._initialized || !self.extension) {
                  return;
                }
                if (domWindow.location.href === COMPOSE_WINDOW_URL) {
                  self._setupComposeWindow(domWindow);
                }
              };
              const removePending = () => {
                try {
                  domWindow.removeEventListener("load", onLoad);
                } catch {}
              };
              self._pendingLoadListeners.add(removePending);
              domWindow.addEventListener("load", onLoad, { once: true });
            }
          };

          Services.wm.addListener(self._windowListener);

          const existing = Services.wm.getEnumerator("msgcompose");
          while (existing.hasMoreElements()) {
            const win = existing.getNext();
            self._setupComposeWindow(win);
          }
        },

        async openSidebar(tabId = null, payload = null) {
          let entry = self._findEntryByTabId(tabId);
          if (!entry && (tabId === null || tabId === undefined)) {
            const recent = Services.wm.getMostRecentWindow("msgcompose");
            for (const candidate of self._windowRegistry.values()) {
              if (candidate.window === recent) {
                entry = candidate;
                break;
              }
            }
          }
          if (!entry) {
            return { opened: false };
          }
          self._setSidebarOpen(entry, true, { persist: true, command: payload || null });
          return { opened: true, winId: entry.winId, tabId: entry.tabId };
        },

        async closeSidebar(winId) {
          const entry = self._findEntryByWinId(winId);
          if (!entry) {
            return { closed: false };
          }
          self._setSidebarOpen(entry, false, { persist: true });
          return { closed: true };
        },

        async getEditorState(winId) {
          const entry = self._findEntryByWinId(winId);
          if (!entry) {
            return null;
          }
          const currentTabId = entry.tabId ?? self._resolveTabId(entry.window);
          if (currentTabId !== null) {
            entry.tabId = currentTabId;
          }
          const state = self._readDraftAndFullText(entry.window);
          return {
            ...state,
            winId: entry.winId,
            tabId: entry.tabId
          };
        },

        async applyTextToEditor(winId, payload) {
          const entry = self._findEntryByWinId(winId);
          if (!entry) {
            throw new ExtensionError("未找到对应的撰写窗口");
          }
          return self._applyToComposeEditor(entry, payload || {});
        },

        onSidebarCommand: new ExtensionCommon.EventManager({
          context,
          name: "composeAssistant.onSidebarCommand",
          register(fire) {
            self._commandListeners.add(fire);
            return () => {
              self._commandListeners.delete(fire);
            };
          }
        }).api(),

        onSelectionChanged: new ExtensionCommon.EventManager({
          context,
          name: "composeAssistant.onSelectionChanged",
          register(fire) {
            self._selectionListeners.add(fire);
            return () => {
              self._selectionListeners.delete(fire);
            };
          }
        }).api()
      }
    };
  }
};
