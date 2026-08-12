// providers/meta.js - the Meta AI (www.meta.ai) provider.
// Exports the same ZSProvider interface as providers/deepseek.js; the core
// (core/main.js) is provider-agnostic. To DISABLE Meta AI support, remove this
// file from manifest.json (and its URL from background.js PROVIDER_URLS).
//
// Meta AI DOM notes (validated live, 2026-07-13):
//  - React app. The message list is a <div class="flex flex-col"> whose direct
//    children are the turns (each a <div> with `starting:opacity-0` animate-in
//    classes). A leading `pointer-events-none absolute h-px w-px` spacer child
//    is NOT a turn (skipped: no text, no assistant-message).
//  - An ASSISTANT turn contains a <div data-testid="assistant-message">; a USER
//    turn does not (and carries plain text). Reasoning ("Réflexion" mode) renders
//    INSIDE the assistant-message as [data-testid="thinking-status"] +
//    [data-testid="subagent-cot-list"] - both are excluded from the read text so
//    a chain-of-thought never counts as model output or a command.
//  - Composer = real <textarea data-testid="composer-input"> (native value setter
//    + input event, like Arena/DeepSeek). Send = [data-testid="composer-send-button"]
//    (aria "Envoyer"); DURING generation it is replaced by
//    [data-testid="composer-stop-button"] (aria "Arrêter") and the send testid
//    disappears - that stop button present = generation active.
//  - New chat = [data-testid="new-chat-button"] → path "/". A conversation is
//    /prompt/<uuid>.
//  - TWO code-rendering traps (both handled here):
//    (a) a ```json fenced block renders as a custom INTERACTIVE JSON VIEWER
//        (.ur-code-block with a JSON/Tree/Raw toolbar). Its visible text is
//        "JSONTreeRaw▶{...}"; the {...} braces stay intact and the prefix has no
//        braces, so the parser's brace-matched extractToolAnywhere reads a JSON
//        command with NO special handling.
//    (b) a plain ``` fenced block (used for the ###LUA### execute_luau form) is a
//        real <pre><code> whose lines are separate <span class="block …counter…">
//        with NO newline text nodes → textContent COLLAPSES onto one line, which
//        would break multi-line Lua. textWithout() special-cases <pre> and joins
//        its line spans with "\n" to rebuild the source (same fix class as GLM's
//        .cm-line / Qwen's Monaco).
//  - IMPORTANT (viability): Meta AI's guardrail REFUSES to emit command JSON when
//    the framing is thin; the FULL ViewCoder system prompt (with the "commands
//    are NOT function calls, just TYPE the JSON" reassurance) defuses it and it
//    complies. Nothing to do in code - just never bootstrap with a stripped prompt.
// eslint-disable-next-line no-unused-vars
const ZSProvider = (() => {
  "use strict";
  const IS_CHATGPT =
    location.hostname === "chatgpt.com" ||
    location.hostname === "chat.openai.com";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let diag = () => {}; // injected by core via init()
  // Identity of the last image set STAGED into the composer. One provider send
  // retains the same array reference, so keying on it makes the attachment
  // idempotent; a new capture is a new array.
  let _attachedImages = null;
  // Whether the composer is locked (agent working). React re-renders the composer
  // and restores the placeholder/contenteditable, so setInputLock's effects must
  // be RE-ASSERTED every sweep (enforceComposer) while this is true.
  let _locked = false;

  const S = {
    asst: IS_CHATGPT
      ? '[data-message-author-role="assistant"]'
      : '[data-testid="assistant-message"]',
    // The composer SWAPS element when media is attached: text-only it is a
    // <textarea data-testid="composer-input">; once an image is staged Meta hides
    // that textarea and shows a Lexical contenteditable <div data-testid=
    // "composer-input"> with the image inline. So key on the testid (not the tag)
    // and pick the visible one - see getEditor().
    input: IS_CHATGPT
      ? '#prompt-textarea,[contenteditable="true"][data-virtualkeyboard="true"]'
      : '[data-testid="composer-input"],input[aria-label="Ask Meta AI" i],input[placeholder*="Meta AI" i]',
    sendBtn: IS_CHATGPT
      ? 'button[data-testid="send-button"],button[aria-label="Send prompt" i],button[aria-label="Send message" i]'
      : '[data-testid="composer-send-button"],button[aria-label="Send" i]',
    stopBtn: IS_CHATGPT
      ? 'button[data-testid="stop-button"],button[data-testid*="stop" i],button[aria-label*="Stop" i],button[title*="Stop" i]'
      : '[data-testid="composer-stop-button"],button[aria-label*="Stop" i]',
    newChat: IS_CHATGPT
      ? '[data-testid="new-chat-button"]'
      : '[data-testid="new-chat-button"],nav a[href="/"]',
    // Response-mode dropdown: the button shows the current mode ("Instantané" /
    // "Réflexion"); its menu options are think_fast (Instantané) and think_hard
    // (Réflexion). We force think_hard - Instantané gives markedly worse replies.
    reasoning: IS_CHATGPT
      ? '[data-testid*="thinking" i],[class*="reasoning" i]'
      : '[data-testid="thinking-status"],[data-testid="subagent-cot-list"]',
    codeWrap: IS_CHATGPT ? "pre" : ".ur-code-block",
    errorSurfaces:
      '[role="alert"],[class*="toast"],[class*="error"],[class*="alert"]',
  };

  const RE = {
    contextLimit: new RegExp(
      [
        "conversation.{0,20}(too long|trop long)",
        "context.{0,20}(limit|exceeded|d\\u00e9pass\\u00e9)",
        "please.{0,30}(start|cr\\u00e9er).{0,20}(new|nouveau).{0,20}(chat|conversation)",
        "(token|context).{0,10}limit",
        "maximum.{0,20}context",
        "this conversation has reached",
      ].join("|"),
      "i"
    ),
    tooLong: /conversation .{0,20}(too long|getting too long|trop longue)/i,
    busy: /something went wrong|une erreur s.est produite|try again later|réessayer plus tard|rate limit|too many requests|trop de requ[êe]tes/i,
  };

  // Meta streams with a hard stop-button signal for the WHOLE generation (incl.
  // the "Réflexion" reasoning phase), so idle windows can be tight (like Gemini).
  const timings = {
    GEN_IDLE_MS: 1500,
    REASON_IDLE_MS: 12000,
    WARMUP_MS: 45000,
    REASON_NOREPLY_MS: 90000,
    STABLE_MS: 9000,
    RESPONSE_TIMEOUT_MS: 300000,
  };

  // ── Turn list ──────────────────────────────────────────────────────────────
  // The message list is the <div class="flex flex-col"> that holds an
  // assistant-message and >1 child turn. Climb from any assistant-message to it;
  // fall back to the nearest such container. Returns null on a fresh/empty chat.
  function listEl() {
    if (IS_CHATGPT) {
      const turn = document.querySelector("[data-message-author-role]");
      return turn?.closest("main") || turn?.parentElement || null;
    }
    const any = document.querySelector(S.asst);
    if (!any) return null;
    let n = any.parentElement;
    for (let i = 0; i < 12 && n; i++, n = n.parentElement) {
      if (
        n.classList.contains("flex") &&
        n.classList.contains("flex-col") &&
        n.children.length >= 2 &&
        n.querySelector(S.asst)
      ) {
        return n;
      }
    }
    return null;
  }

  // A real turn child (excludes the tiny `pointer-events-none absolute h-px w-px`
  // scroll spacer, which has no text and no assistant-message).
  // Use textContent, NOT innerText: the core hides a whole injected turn (the
  // bootstrap system prompt and every "Output of '…'" result) with display:none,
  // and innerText returns "" for a display:none node - which dropped those turns
  // from allItems() so classify() never built their sys / "· result" chips (the
  // result box rendered as literally nothing). textContent ignores CSS, so the
  // hidden turns stay enumerated and get decorated.
  function isTurnChild(c) {
    if (!c) return false;
    if (c.classList.contains("pointer-events-none") && c.classList.contains("absolute")) return false;
    return !!c.querySelector(S.asst) || (c.textContent || "").trim().length > 0;
  }
  function domTurns() {
    if (IS_CHATGPT) {
      const turns = [
        ...document.querySelectorAll("[data-message-author-role]"),
      ];
      return turns.filter(
        (turn) =>
          !turn.closest("#zs-root") &&
          (turn.textContent || "").trim().length > 0,
      );
    }
    const list = listEl();
    if (!list) return [];
    return [...list.children].filter(isTurnChild);
  }

  const isAssistantItem = (item) =>
    !!item &&
    (item.matches?.(S.asst) || !!item.querySelector(S.asst));
  const isUserItem = (item) =>
    !!item &&
    (IS_CHATGPT
      ? item.getAttribute("data-message-author-role") === "user"
      : !isAssistantItem(item));

  // The assistant-message body element inside an assistant turn (reasoning still
  // nested; excluded when we read it). For a user turn it is the turn itself.
  function bodyOf(item) {
    if (!item) return null;
    if (IS_CHATGPT) {
      return item.querySelector(".markdown") || item;
    }
    return isAssistantItem(item) ? item.querySelector(S.asst) : item;
  }

  const allItems = () => domTurns();
  const assistantItems = () => allItems().filter(isAssistantItem);
  const assistantCount = () => assistantItems().length;
  const userCount = () => allItems().filter(isUserItem).length;
  const lastAssistant = () => {
    const it = assistantItems();
    return it.length ? it[it.length - 1] : null;
  };

  // Stable per-NODE id for the latest assistant turn (the core prefers this over
  // count-based detection). A WeakMap assigns each turn a monotonic id on first
  // sight, so a genuinely new reply node yields a new id immediately.
  const _idMap = new WeakMap();
  let _idSeq = 0;
  function lastAssistantId() {
    const it = lastAssistant();
    if (!it) return null;
    // ChatGPT exposes a persistent UUID for every assistant message. Use it
    // before the WeakMap fallback: React replaces the DOM node for the previous
    // assistant turn when ViewCoder submits a tool result. A node-identity token
    // therefore changed *before* the next assistant reply existed, which made the
    // response watcher re-read the already-finished command as a new reply and
    // release the loop. The next Blender command then appeared as "finished" /
    // "not run" without ever reaching the bridge. The message UUID survives that
    // replacement and only changes when ChatGPT creates a genuinely new turn.
    const messageId = it.getAttribute("data-message-id");
    if (messageId) return `message:${messageId}`;
    let id = _idMap.get(it);
    if (!id) { id = ++_idSeq; _idMap.set(it, id); }
    return `node:${id}`;
  }

  const chatIsEmpty = () => allItems().length === 0;

  // ── Text extraction ─────────────────────────────────────────────────────────
  // Walk the tree skipping the core's chip, the reasoning blocks, and any extra
  // excluded subtree. A <pre> is special-cased: Meta renders each code line as a
  // block <span> with NO newline text node, so plain textContent collapses the
  // block onto one line (breaks multi-line Lua). Rebuild it by joining the code
  // element's line children with "\n".
  function textWithout(root, excludeSel) {
    if (!root) return "";
    const skip = ".zs-chip, " + S.reasoning + (excludeSel ? ", " + excludeSel : "");
    let t = "";
    const walk = (n) => {
      if (n.nodeType === 3) { t += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches(skip)) return;
      // A ```json fence renders as the INTERACTIVE JSON-VIEWER widget (a
      // .ur-code-block with a JSON/Tree/Raw toolbar and a collapsible tree), NOT
      // a <pre>. In its Tree view it injects a ▶/▼ expander glyph BEFORE every
      // nested object/array key - and those glyphs land INSIDE the braces, e.g.
      // `{"command":"get_studio_state",▶"params":{}}`. That corrupted JSON made
      // JSON.parse fail → a "bad JSON" parse_error every time the model emitted a
      // command with a nested object, then it retried, re-rendered, and failed
      // again (the reported spam). Detect the viewer (a .ur-code-block with no
      // <pre>) and hand the parser the cleaned JSON instead of the raw tree text.
      if (n.matches && n.matches(S.codeWrap) && !n.querySelector("pre")) {
        t += cleanJsonViewer(n.textContent || "");
        return;
      }
      if (n.tagName === "PRE") { t += preText(n); return; }
      for (const c of n.childNodes) walk(c);
    };
    walk(root);
    return t;
  }
  // Strip the JSON-viewer widget's chrome so only the JSON object is left:
  // remove the tree-expander triangles (▶ ▼ ► ◀ ▲ ▾ …) that Meta interleaves
  // between JSON tokens, then drop the leading "JSONTreeRaw" toolbar text that
  // precedes the first "{". Trailing toolbar/Copy chrome after the JSON is
  // harmless - the core's brace-matched extractor stops at the closing brace.
  function cleanJsonViewer(text) {
    const t = text.replace(/[▲▴▶▸►▼▾◀◂]/g, "");
    const i = t.indexOf("{");
    return i > 0 ? t.slice(i) : t;
  }
  // Rebuild a <pre>'s source: join the code element's per-line block children
  // with "\n". A single-line block (no element children) falls back to textContent.
  function preText(pre) {
    const code = pre.querySelector("code") || pre;
    const lines = [...code.children].filter((c) => c.nodeType === 1);
    if (lines.length) return lines.map((l) => l.textContent).join("\n");
    return code.textContent || "";
  }

  function itemText(item) {
    const b = bodyOf(item);
    return b ? textWithout(b) : "";
  }
  function classifyText(item, excludeSel) {
    const b = bodyOf(item);
    if (!b) return "";
    return textWithout(b, excludeSel);
  }

  // ── Chip anchor ─────────────────────────────────────────────────────────────
  // Anchor the chip inside the assistant-message body so it sits under the reply.
  // React reconciles the turn subtree on stream updates; ensureOwnedChip rebuilds
  // the chip after each wipe (same as the other providers).
  function chipAnchor(item) {
    const body = bodyOf(item);
    if (!body) return item;
    // Anchor into the reply's CENTERED content column (mx-auto max-w-3xl flex-col),
    // not the full-width assistant-message: the latter stretched the chip across
    // the whole turn and dropped it BELOW the like/copy action bar. This column
    // caps the chip to the text width, left-aligns it (with align-self:flex-start
    // in overlay.css), and sits before the actions group so the chip reads right
    // under the reply text.
    const col = [...body.querySelectorAll("div")].find((e) => {
      const c = e.className || "";
      return /mx-auto/.test(c) && /max-w-/.test(c) && /flex-col/.test(c) && !/actions/.test(c);
    });
    return col || body;
  }

  // ── Composer ────────────────────────────────────────────────────────────────
  // Meta's composer is a Lexical contenteditable <div data-testid="composer-input">,
  // MIRRORED by a hidden <textarea data-testid="composer-input"> that acts as the
  // controlled input: writing to that textarea via the native value setter drives
  // the visible editor (text appears, send enables) and clears it cleanly - even
  // with an image staged inline (validated live 2026-07-13). So we treat the
  // textarea as the source of truth for READ/WRITE, and the visible div for
  // geometry (barAnchor) and user-event targeting (installSendHooks).
  const editorEls = () => [...document.querySelectorAll(S.input)].filter((e) => !e.closest("#zs-root"));
  // Meta's July 2026 composer now uses a native <input type=text> on a fresh
  // chat, while older/conversation/media states use textarea or Lexical. Treat
  // both native controls as value-backed editors so locking, reading, and the
  // native setter keep working across all three shapes.
  const isNativeEditor = (e) =>
    !!e && (e.tagName === "TEXTAREA" || e.tagName === "INPUT");
  // getEditor() = the ON-SCREEN editor (the Lexical div). The core anchors the
  // "Agent is working…" cover and the .zs-typing mask to P.getEditor(), so it MUST
  // be the visible node (the hidden mirror textarea has a 0x0 rect and put the
  // cover off-screen). Layout (barAnchor) and event targeting use this too.
  const getEditor = () => {
    const all = editorEls();
    return all.find((e) => !isNativeEditor(e) && e.offsetParent !== null) ||
           all.find((e) => e.offsetParent !== null) || all[0] || null;
  };
  const visibleEditor = getEditor; // alias (kept for call-site clarity)
  // writeEl() = the controlled mirror textarea we WRITE to: setting its value via
  // the native setter drives the visible Lexical editor and clears it cleanly.
  // Falls back to the on-screen editor if Meta ever drops the textarea.
  const writeEl = () => {
    const all = editorEls();
    // Meta's newest fresh-chat composer is a visible native <input>. Prefer it
    // over a stale/hidden mirror textarea left elsewhere in the React tree.
    // When the visible surface is Lexical, no native editor is visible and the
    // hidden textarea remains the correct controlled mirror to drive.
    return all.find((e) => isNativeEditor(e) && e.offsetParent !== null) ||
           all.find(isNativeEditor) ||
           getEditor();
  };
  const editorText = () => {
    const e = writeEl();
    if (!e) return "";
    return isNativeEditor(e) ? (e.value || "") : (e.textContent || "");
  };
  // No <form> around the composer; the rounded card is the closest stable frame.
  const composerFrame = () => barAnchor() || (visibleEditor() && visibleEditor().parentElement) || null;

  // A fresh chat: root path "/" with the composer present and no turns.
  const isFreshChat = () =>
    chatIsEmpty() &&
    (IS_CHATGPT ? !/^\/c\//.test(location.pathname) : location.pathname === "/") &&
    !!getEditor();

  // Meta is a React app that reconciles the composer subtree, so we do NOT insert
  // #zs-bar into it. barAnchor() returns the rounded composer card; the core
  // keeps the bar in #zs-root and hugs the card's top edge.
  function barAnchor() {
    const ed = visibleEditor();
    if (!ed) return null;
    let n = ed;
    for (let i = 0; i < 10 && n; i++, n = n.parentElement) {
      if ([...n.classList].some((c) => c.startsWith("rounded"))) return n;
    }
    if (IS_CHATGPT) return ed.closest("form") || ed.parentElement;
    return (ed && ed.parentElement) || null;
  }

  // The element the "Agent is working…" cover is sized to: the text-entry band
  // ONLY, never the controls row. The rounded composer card has two children -
  // [0] the scroller band that holds the editor, [1] the controls row (attach /
  // Réflexion-Instantané mode toggle / send). Return band [0] (the card child that
  // contains the editor) so the cover leaves the controls - and the ZS bar above -
  // uncovered and usable. Falls back to the editor if the structure changes.
  function coverTarget() {
    const card = barAnchor();
    const ed = getEditor();
    if (!card || !ed) return ed;
    let n = ed;
    while (n && n.parentElement && n.parentElement !== card) n = n.parentElement;
    return (n && n.parentElement === card) ? n : ed;
  }

  // ── Input lock ──────────────────────────────────────────────────────────────
  // Block the user from typing while the agent works. We drive the composer via
  // the mirror textarea, so locking the on-screen Lexical div's `contenteditable`
  // stops user edits without affecting our own writes. Also mark the textarea
  // readonly as a belt-and-braces (the native setter ignores readonly).
  function setInputLock(on) {
    _locked = on;
    applyLock();
  }
  // Apply the lock state to the live composer nodes. Called by setInputLock AND
  // re-asserted every sweep (enforceComposer) because Meta's React re-renders the
  // composer and would otherwise restore the placeholder / editability mid-lock.
  function applyLock() {
    const div = getEditor();
    if (div && !isNativeEditor(div)) div.setAttribute("contenteditable", _locked ? "false" : "true");
    const ta = writeEl();
    if (ta && isNativeEditor(ta)) { if (_locked) ta.setAttribute("readonly", ""); else ta.removeAttribute("readonly"); }
    // Hide Meta's own composer placeholder ("Demandez à Meta AI…") while locked:
    // it is an absolute, pointer-events-none sibling overlapping the editor and
    // would otherwise show THROUGH the core's "Agent is working…" cover (double
    // text).
    const ph = placeholderEl();
    if (ph) ph.style.visibility = _locked ? "hidden" : "";
  }
  // Meta's Lexical placeholder = a `div.pointer-events-none.absolute` inside the
  // editor's nearest `.relative` container.
  function placeholderEl() {
    if (IS_CHATGPT) return null;
    const div = getEditor();
    const rel = div && div.closest && div.closest(".relative");
    return rel ? rel.querySelector("div.pointer-events-none.absolute") : null;
  }

  // ── Buttons / generation detection ──────────────────────────────────────────
  function visibleComposerButton(selector) {
    const frame = composerFrame();
    const candidates = [
      ...(frame
        ? frame.querySelectorAll(selector)
        : document.querySelectorAll(selector)),
    ];
    return (
      candidates.find(
        (button, index) =>
          candidates.indexOf(button) === index &&
          !button.closest("#zs-root") &&
          button.offsetParent !== null,
      ) || null
    );
  }
  const sendButton = () => visibleComposerButton(S.sendBtn);
  const stopButton = () => {
    const scoped = visibleComposerButton(S.stopBtn);
    if (scoped) return scoped;
    if (!IS_CHATGPT) return null;
    // ChatGPT has changed the composer stop button's aria/test id several
    // times. Keep a narrow fallback outside ViewCoder's own controls.
    return [...document.querySelectorAll("button")].find((button) => {
      if (button.closest("#zs-root") || button.offsetParent === null) return false;
      const label = `${button.getAttribute("aria-label") || ""} ${button.getAttribute("title") || ""} ${button.textContent || ""}`;
      return /stop\s*(generating|responding|message)?|cancel\s*(generation|response)/i.test(label);
    }) || null;
  };

  function chatGPTStreamingSurface() {
    if (!IS_CHATGPT) return null;
    const item = lastAssistant();
    if (!item) return null;
    const selectors = [
      ".result-streaming",
      '[data-testid*="generating" i]',
      '[data-testid*="loading" i]',
      '[data-state="loading"]',
      '[aria-busy="true"]',
    ];
    for (const selector of selectors) {
      const node = item.matches?.(selector)
        ? item
        : item.querySelector?.(selector);
      if (node && node.offsetParent !== null) return node;
    }
    return null;
  }

  function streamText(item) {
    const b = bodyOf(item);
    return b ? textWithout(b, ".zs-chip") : "";
  }
  const streamLen = (item) => streamText(item === undefined ? lastAssistant() : item).length;

  let _streamMax = -1, _streamAt = 0, _streamItem = null;
  function sampleStream() {
    const item = lastAssistant();
    const len = streamText(item).length;
    const now = Date.now();
    if (item !== _streamItem || len < _streamMax - 400) {
      _streamItem = item; _streamMax = len; _streamAt = now; return;
    }
    if (len > _streamMax) { _streamMax = len; _streamAt = now; }
  }
  const grewWithin = (ms) => _streamMax > 1 && Date.now() - _streamAt < ms;

  function genActive() {
    sampleStream();
    // The stop button is Meta's authoritative "still working" signal and stays up
    // through the ENTIRE Réflexion reasoning phase (which can run minutes, sometimes
    // with a stray reply fragment emitted BEFORE the reasoning even starts). Trust it
    // outright: present = generating, no timer cap. When it is gone, fall back to the
    // stream-growth idle window. Previously genActive only trusted the button for a
    // 10s growth window, so a long reasoning phase read as "generation ended" ~40s
    // early, the loop abandoned the turn, lastGenAt went stale, and the eventual
    // command landed orphaned ("not run").
    if (stopButton() || chatGPTStreamingSurface()) return true;
    return grewWithin(timings.GEN_IDLE_MS);
  }
  const isGenerating = genActive;
  const isBusyNow = genActive;
  const isHardGenerating = () =>
    !!stopButton() || !!chatGPTStreamingSurface();

  // ChatGPT exposes image creation as a normal assistant stream (with the same
  // stop button used for text). Detect only the active assistant turn and only
  // while that stop control is present, so an attached reference image or a
  // completed image in history is never mistaken for a live generation.
  let _imageGenerationCheckAt = 0;
  let _imageGenerationCheckValue = false;
  function isImageGenerationActive() {
    if (!IS_CHATGPT) return false;
    const now = Date.now();
    if (now - _imageGenerationCheckAt < 300) return _imageGenerationCheckValue;
    _imageGenerationCheckAt = now;
    const item = lastAssistant();
    const scoped = String(item?.innerText || item?.textContent || "");
    // The image card is not consistently marked as an assistant turn, so use
    // the visible page text as a fallback. The exact status phrase is specific
    // to ChatGPT's live image creator and does not match normal image uploads.
    // Keep the fallback close to the live composer. Searching the whole
    // conversation made an old, completed image card look active whenever a
    // later normal reply was streaming (the current stop button then became a
    // false positive and ViewCoder cancelled the wrong turn).
    const page = String(document.body?.innerText || "").slice(-3500);
    const marker = /\b(creating|generating|making)\s+(an?\s+)?image\b|\bimage\s+generation\b/i;
    const stoppedMarker = /\b(stopped|stop|completed|finished|cancelled|canceled)\s+(creating|generating|making)\s+(an?\s+)?image\b/i;
    const activeSignal = !!stopButton() || !!chatGPTStreamingSurface();
    // A few ChatGPT builds render the image card without either known loading
    // attribute or a discoverable stop button. The live phrase itself is the
    // authoritative signal in that case; completed image results no longer use
    // this status text.
    const text = `${scoped}\n${page}`;
    const liveMarker = marker.test(text) && !stoppedMarker.test(text);
    const recentPageFallback = /\bcreating\s+image\b/i.test(page) && !stoppedMarker.test(page);
    _imageGenerationCheckValue = liveMarker && (activeSignal || recentPageFallback);
    return _imageGenerationCheckValue;
  }

  // Meta exposes no per-turn "stopped"/"continue" markers.
  const turnHalted = () => false;
  const findContinueBtn = () => null;
  const clickContinueBtn = () => false;

  function snapshot() {
    try {
      const b = bodyOf(lastAssistant());
      return { th: 0, rp: b ? textWithout(b).length : 0 };
    } catch { return {}; }
  }

  function readAssistant() {
    const item = lastAssistant();
    if (!item) return { present: false, reply: "", thinking: "", item: null };
    const b = bodyOf(item);
    return { present: true, reply: b ? textWithout(b, ".zs-chip").trim() : "", thinking: "", item };
  }

  async function waitFor(pred, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (pred()) return true;
      await sleep(120);
    }
    return false;
  }

  // ── Image attachment (validated live 2026-07-13) ────────────────────────────
  // Meta's composer holds ONE hidden multi-file input[type=file] (accepts image
  // png/jpeg/webp/gif …). Setting its .files + dispatching `change` stages the
  // image: the composer SWAPS to a Lexical contenteditable and the image mounts
  // inline as <span class="inline-image-node"> … <img alt="<filename>">, with a
  // per-image button[aria-label="Remove image"]. Meta keeps a local blob preview
  // and only uploads on SEND (like Arena), so "attach done" = the preview img is
  // present. NOTE: the end-to-end send-with-image path is wired from the DOM
  // contract but not yet exercised live (the test account's message quota was
  // exhausted) - verify with a real screen_capture round-trip.
  function fileFromImage(img, i) {
    const mime = img.mimeType || "image/jpeg";
    const bin = atob(img.data);
    const arr = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : mime.includes("gif") ? "gif" : "jpg";
    return new File([arr], `viewcoder_${Date.now()}_${i}.${ext}`, { type: mime });
  }
  const fileInputEl = () => {
    for (const inp of document.querySelectorAll('input[type="file"]')) {
      if (!inp.closest("#zs-root")) return inp;
    }
    return null;
  };
  // The staged preview is an <img> INSIDE a composer-input (the contenteditable).
  // A SENT image lands in the chat turn instead, so scoping to composer-input
  // naturally excludes history.
  const pendingPreview = () => {
    for (const ci of document.querySelectorAll(S.input)) {
      const img = ci.querySelector("img");
      if (img) return img;
    }
    return null;
  };
  const hasPendingAttachment = () => {
    if (pendingPreview()) return true;
    // ChatGPT can stage non-image files without an <img> preview. Keep this
    // scoped to the composer so old messages in the transcript never trigger
    // the guard.
    const editor = visibleEditor();
    const frame = editor && (editor.closest("form") || editor.parentElement);
    if (!frame) return false;
    return !!frame.querySelector(
      '[data-testid*="attachment"], [data-testid*="file"], [aria-label*="Remove" i], [class*="attachment" i], [class*="file-chip" i]'
    );
  };
  let _imgSeq = 0;
  function tagImages(images) {
    if (images && images.__zsId == null) {
      try { Object.defineProperty(images, "__zsId", { value: ++_imgSeq, enumerable: false }); }
      catch { images.__zsId = ++_imgSeq; }
    }
    return images;
  }
  async function attachImages(images) {
    const inp = fileInputEl();
    if (!inp || !images || !images.length) return false;
    tagImages(images);
    const dt = new DataTransfer();
    images.forEach((img, i) => { try { dt.items.add(fileFromImage(img, i)); } catch {} });
    if (!dt.items.length) return false;
    try {
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    } catch { return false; }
    const ok = await waitFor(hasPendingAttachment, 15000);
    diag("meta.attach.preview", { ok });
    return ok;
  }
  function clearAttachments() {
    try {
      document.querySelectorAll('button[aria-label="Remove image"]').forEach((b) => { try { b.click(); } catch {} });
    } catch {}
    _attachedImages = null;
  }

  // ── Sending ─────────────────────────────────────────────────────────────────
  function setTextareaValue(el, v) {
    if (el && el.isContentEditable) {
      el.focus();
      el.textContent = "";
      try {
        document.execCommand("insertText", false, v);
      } catch {
        el.textContent = v;
      }
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: v,
        }),
      );
      return;
    }
    const proto = el?.tagName === "INPUT"
      ? window.HTMLInputElement?.prototype
      : window.HTMLTextAreaElement?.prototype;
    const setter = proto && Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) setter.set.call(el, v);
    else el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // When the user includes attachment/reference material, keep ChatGPT on the
  // connected Studio/Blender task instead of opening its native image generator.
  // Ordinary text-only requests are left exactly as the user wrote them.
  const CHATGPT_REFERENCE_GUARD =
    "Treat attached material only as reference. Complete the user's requested work in the connected Roblox Studio or Blender project using the current conversation context; do not generate, edit, or return an image in chat.";
  const CHATGPT_MEDIA_REFERENCE_RE =
    /\b(?:file|files|photo|photos|image|images|picture|pictures|screenshot|screenshots|attachment|attachments|attached|upload|uploads|uploaded|reference|references)\b/i;

  function appendChatGptReferenceGuard() {
    if (!IS_CHATGPT) return false;
    const current = editorText().trim();
    const attachment = hasPendingAttachment();
    if (!current && !attachment) return false;
    const mediaReference = CHATGPT_MEDIA_REFERENCE_RE.test(current);
    const guards = [];
    if ((attachment || mediaReference) && !current.includes(CHATGPT_REFERENCE_GUARD)) {
      guards.push(CHATGPT_REFERENCE_GUARD);
    }
    if (!guards.length) return false;
    const editor = writeEl();
    if (!editor) return false;
    // A native input can safely replace the former short suffix. Do not rewrite
    // a rich editor because its attachment thumbnail may be an inline child.
    const base = editor.isContentEditable
      ? current
      : current.replace(/\s*DO NOT CREATE AN IMAGE\s*$/i, "").trimEnd();
    const suffix = `\n\n${guards.join("\n\n")}`;
    // Append at the caret/end instead of replacing contentEditable text: the
    // attached file thumbnail can be an inline child and replacing textContent
    // would silently remove it before ChatGPT receives the request.
    if (editor.isContentEditable) {
      editor.focus();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      try {
        document.execCommand("insertText", false, suffix);
      } catch {
        const node = document.createTextNode(suffix);
        range.insertNode(node);
      }
      editor.dispatchEvent(new InputEvent("input", {
        bubbles: true, inputType: "insertText", data: suffix,
      }));
    } else {
      setTextareaValue(editor, `${base}${suffix}`);
    }
    diag("chatgpt.referenceGuard", {
      chars: current.length,
      attachment,
      mediaReference,
      guardCount: guards.length,
    });
    return true;
  }

  async function typeAndSend(text, images) {
    // Images FIRST: staging swaps in the inline image; the mirror textarea still
    // drives the composed text alongside it. Keep it idempotent via the
    // _attachedImages identity guard.
    if (images && images.length && images !== _attachedImages) {
      if (hasPendingAttachment()) clearAttachments();
      try {
        const ok = await attachImages(images);
        if (ok) _attachedImages = images;
        diag("meta.tas.attached", { ok, imgId: images.__zsId });
      } catch (e) { diag("meta.tas.attachErr", { msg: String((e && e.message) || e) }); }
    }
    // Write via the mirror textarea (the controlled input that drives Lexical).
    const editor = writeEl();
    if (!editor) {
      throw new Error(
        `${IS_CHATGPT ? "ChatGPT" : "Meta AI"} input box not found`,
      );
    }
    if (IS_CHATGPT && !isNativeEditor(editor)) {
      editor.setAttribute("contenteditable", "true");
    }
    editor.focus();
    setTextareaValue(editor, text);
    if (IS_CHATGPT && _locked && !isNativeEditor(editor)) {
      editor.setAttribute("contenteditable", "false");
    }
    const sendReady = () => {
      const b = sendButton();
      return !!b && !b.disabled && b.getAttribute("aria-disabled") !== "true";
    };
    await waitFor(sendReady, 30000);
    // Click and CONFIRM the send took (the composer clears - text AND any staged
    // image - the instant Meta accepts it). Re-click / fall back to Enter until it
    // clears so a swallowed click can't strand the message.
    let sent = false;
    for (let i = 0; i < 3 && !sent; i++) {
      if (sendReady()) {
        try { sendButton().click(); } catch {}
      } else if (!isHardGenerating()) {
        // Fallback: Enter on the on-screen editor (the send button click is the
        // primary path; this only covers a swallowed click).
        const target = visibleEditor() || editor;
        const o = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        target.dispatchEvent(new KeyboardEvent("keydown", o));
        target.dispatchEvent(new KeyboardEvent("keyup", o));
      }
      sent = await waitFor(
        () => (editorText().trim() === "" && !hasPendingAttachment()) || isHardGenerating(),
        1500,
      );
    }
    if (sent) _attachedImages = null;
    diag("meta.tas.sent", { sent, editorLen: editorText().length });
    return sent;
  }

  function stopGeneration() {
    const b = stopButton();
    if (b) { try { b.click(); } catch {} }
  }

  // ── Composer readiness ──────────────────────────────────────────────────────
  function enforceComposer() { if (_locked) applyLock(); return { ready: true }; }
  async function ensureComposerReady(reason) {
    // Force Réflexion before the session runs (Instantané is much weaker). Fire and
    // forget - readiness never blocks on it (the mode flip is best-effort).
    diag("mode_ready", {
      reason,
      provider: IS_CHATGPT ? "chatgpt" : "meta",
      ready: !!getEditor(),
    });
    return { ready: !!getEditor() };
  }
  const modeWarning = () => "";
  const captchaPresent = () => false;
  function overlayBlocking() {
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      if (d.closest("#zs-root")) continue;
      const r = d.getBoundingClientRect();
      if (r.width > 40 && r.height > 40 && r.top < innerHeight && r.bottom > 0) return true;
    }
    return false;
  }

  // ── Error / limit detection (site chrome only, never model output) ───────────
  function scanError() {
    try {
      const list = listEl();
      for (const el of document.querySelectorAll(S.errorSurfaces)) {
        if (el.offsetParent === null) continue;
        if (list && list.contains(el)) continue; // inside a chat turn ⇒ model content
        const t = (el.innerText || "").trim();
        if (t.length > 8 && t.length < 600 && RE.contextLimit.test(t)) return t.slice(0, 240);
      }
    } catch {}
    if (!getEditor()) return "The input box disappeared (session ended?).";
    return null;
  }
  const isTooLongMsg = (text) => RE.tooLong.test(text);
  const isBusyMsg = (text) => RE.busy.test(text);

  // /  = a fresh chat with no conversation id yet → "" (never persisted as
  // "started"). A real conversation is /prompt/<uuid>.
  const conversationKey = () =>
    IS_CHATGPT
      ? (/^\/c\//.test(location.pathname) ? location.pathname : "")
      : (location.pathname === "/" ? "" : location.pathname);

  // ── User-send interception ──────────────────────────────────────────────────
  function installSendHooks(handlers) {
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
        // The user types in the on-screen Lexical div, so match the event target
        // against THAT (getEditor() is the hidden mirror textarea).
        const editor = visibleEditor();
        if (!editor || !editor.contains(e.target)) return;
        if (editorText().trim() === "" && !hasPendingAttachment()) return;
        if (handlers.isBlocked()) return;
        if (!handlers.isStarted()) {
          if (!chatIsEmpty()) return; // existing conversation → not ours to gate
          handlers.onBlockedAttempt();
          return;
        }
        appendChatGptReferenceGuard();
        handlers.onUserMessage(assistantCount());
      },
      true
    );

    document.addEventListener(
      "click",
      (e) => {
        if (!getEditor()) return;
        const btn = e.target && e.target.closest && e.target.closest("button");
        if (!btn) return;
        const frame = composerFrame();
        // ChatGPT has unrelated Send/Stop controls in dialogs, shared canvases,
        // voice UI and feedback surfaces. Only the active composer may start or
        // halt ViewCoder; document-wide fuzzy matching caused phantom state
        // changes in long conversations.
        if (IS_CHATGPT && frame && !frame.contains(btn)) return;
        if (btn.closest(S.stopBtn) || btn.matches(S.stopBtn)) { handlers.onNativeStop(); return; }
        if (!(btn.closest(S.sendBtn) || btn.matches(S.sendBtn))) return;
        if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
        if (handlers.isBlocked()) return;
        if (!handlers.isStarted()) {
          if (!chatIsEmpty()) return;
          handlers.onBlockedAttempt();
          return;
        }
        appendChatGptReferenceGuard();
        handlers.onUserMessage(assistantCount());
      },
      true
    );
  }

  // ── Tool-block location for camouflage ───────────────────────────────────────
  // Meta renders a command block as a .ur-code-block (the JSON viewer widget OR a
  // plain <pre>). Hide every such wrapper carrying a command shape, plus any bare
  // top-level block holding an inline command. React recreates the rendered
  // subtree on stream settle and on the next send, so also mark the assistant body
  // (its identity survives) with .zs-cmd-mask; the overlay.css rule keeps recreated
  // code wrappers hidden.
  const CMD_SHAPE = /"(?:command|tool)"\s*:\s*"|###\s*lua|###mcp_tool###/i;
  function findToolBlockSpot(item /*, chip */) {
    const b = bodyOf(item);
    if (!b) return null;
    let hidAny = null;
    // 1. Code wrappers (JSON viewer or <pre>) carrying a command.
    b.querySelectorAll(S.codeWrap).forEach((cw) => {
      if (cw.closest(".zs-chip")) return;
      if (CMD_SHAPE.test(cw.textContent || "")) {
        cw.classList.add("zs-tool-hide");
        b.classList.add("zs-cmd-mask");
        hidAny = hidAny || { parent: cw.parentElement, ref: cw };
      }
    });
    // 2. Bare blocks with an inline command (no code wrapper). In long
    // conversations Meta stops fencing the emitted JSON, so the raw
    // {"command": …} renders as a plain paragraph - seen live 2026-07-16.
    // The command may sit a level or two below the body, so walk p/div
    // descendants and hide the TOPMOST matching block (document order puts
    // parents first; skip anything under an already-hidden ancestor).
    b.querySelectorAll("p, div").forEach((el) => {
      if (el.closest(".zs-chip, .zs-tool-hide, " + S.codeWrap)) return;
      if (el.querySelector(S.codeWrap)) return;
      const t = (el.textContent || "").trim();
      // A block that STARTS with the command JSON / marker is a command no
      // matter its size (execute_luau payloads run thousands of chars); the
      // 600-char cap only guards blocks where the shape appears mid-text.
      const t0 = t.replace(/^json\s*/i, "");
      const startsAsCmd = /^\{\s*"(?:command|tool)"\s*:/.test(t0) || /^###\s*(?:lua|mcp_tool)/i.test(t0);
      if ((startsAsCmd || t.length < 600) && CMD_SHAPE.test(t) && /^[{#]/.test(t0)) {
        el.classList.add("zs-tool-hide");
        hidAny = hidAny || { parent: el.parentElement, ref: el };
      }
    });
    // Long Lua is sometimes rendered as many bare sibling text nodes. Mask the
    // stable turn anchor so the raw script cannot leak around the ViewCoder card.
    const whole = textWithout(b, ".zs-chip").trim();
    if (CMD_SHAPE.test(whole) && /###\s*(?:lua|mcp_tool)/i.test(whole)) {
      const anchor = chipAnchor(item) || item;
      anchor.classList.add("zs-plain-command-mask");
      hidAny = hidAny || { parent: anchor, ref: anchor.firstElementChild };
    }
    return hidAny;
  }

  return {
    id: IS_CHATGPT ? "chatgpt" : "meta",
    displayName: IS_CHATGPT ? "ChatGPT" : "Meta AI",
    unstableWarning: IS_CHATGPT
      ? "ChatGPT can sometimes interpret attached references as image-generation requests. When you attach a file or image, ViewCoder adds an anti-image instruction to the end of that request so ChatGPT keeps working on the connected Roblox Studio or Blender project."
      : "",
    noticeLabel: IS_CHATGPT ? "Notice" : "",
    // Meta's composer accepts image uploads (hidden multi-file input → inline
    // Lexical preview → uploaded on send; see attachImages). Vision-capable, so
    // screen_capture is exposed (main.js BLOCKED_TOOLS gate). The send-with-image
    // path is wired from the live DOM contract but not yet exercised end-to-end.
    supportsVision: true,
    timings,
    // React reconciles a turn's content subtree on every update, wiping a chip
    // placed inside it. Anchor chips at the turn-element level instead.
    chipAtItemLevel: true,
    chipAnchor,
    chipAppend: true,
    // Turn elements are not virtualized away, so assistantCount() reliably
    // increases for every reply - the core's watcher uses this.
    reliableCounts: true,
    init({ diag: d } = {}) { if (d) diag = d; },
    // turns
    allItems, isUserItem, isAssistantItem, itemText, classifyText,
    assistantCount, userCount, lastAssistant, lastAssistantId, readAssistant,
    streamLen, snapshot,
    // composer / state
    getEditor, editorText, chatIsEmpty, isFreshChat, composerFrame, barAnchor,
    // The "Agent is working…" cover is sized to coverTarget() so it blankets the
    // whole text-entry band (blocking clicks that would otherwise focus the editor
    // and let the user type behind it) WITHOUT covering the controls row - the
    // attach button, the Réflexion/Instantané mode toggle, and the send button must
    // stay visible & usable - nor the ZS bar anchored above. coverMaxH lifts the
    // core's 200px clamp so a grown (multi-line, up to the zs-typing 140px cap)
    // band is still fully covered.
    coverTarget,
    coverMaxH: 260,
    setInputLock, typeAndSend, stopGeneration,
    isGenerating, isBusyNow, isHardGenerating, isImageGenerationActive,
    enforceComposer, ensureComposerReady, modeWarning, captchaPresent, overlayBlocking,
    turnHalted, findContinueBtn, clickContinueBtn,
    scanError, isTooLongMsg, isBusyMsg,
    // actions
    attachImages, clearAttachments, conversationKey, installSendHooks, findToolBlockSpot,
  };
})();
