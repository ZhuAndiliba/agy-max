(() => {
  const STYLE_ATTR = 'data-agy-beta-ai-style';
  const POWERTOOLS_ROOT_ATTR = 'data-agy-powertools-root';
  const GHOST_ACTIVE_ATTR = 'data-agy-ghost-active';

  const PREDICT_TIMEOUT_MS = 15000;
  const TURN_STATE_LIMIT = 100;
  const PREDICT_FAIL_COOLDOWN_MS = 60000;
  const LOADING_GRACE_MS = 160;
  const LOADING_ROTATE_MS = 2200;
  const LOADING_FADE_MS = 150;
  const PREDICT_LOADING_PHRASES = [
    ['大脑飞速旋转中…', 'Spinning up the next idea...'],
    ['正在偷看上下文…', 'Peeking at the context...'],
    ['顺着思路往下猜…', 'Following your train of thought...'],
    ['帮你先起个头…', 'Drafting a quick opener...'],
    ['预判你的下一步…', 'Anticipating your next move...'],
    ['速读刚才的内容…', 'Skimming the last turn...'],
    ['灵感正在路上…', 'Catching a good follow-up...'],
    ['替你打个草稿…', 'Sketching your next prompt...'],
    ['从上下文找线索…', 'Reading between the lines...'],
    ['琢磨接下来问什么…', 'Thinking of what comes next...']
  ];

  const COMPOSER_EXCLUDED_ANCESTOR = [
    '[data-testid="agy-subagent-popover"]',
    '[data-testid="subagent-tab-conversation"]',
    '[data-testid*="search"]',
    '[role="search"]',
    '[role="dialog"]',
    '[data-agy-editor-slot]',
    '[data-agy-powertools-root]'
  ].join(', ');

  const EMPTY_ZERO_WIDTH_RE = /[\u200b\ufeff]/g;

  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG',
    'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LI',
    'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD',
    'TFOOT', 'TH', 'THEAD', 'TR', 'UL'
  ]);
  const SKIP_TAGS = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'SVG']);

  function getChildrenList(node) {
    if (!node) return [];
    if (node.childNodes && node.childNodes.length) return Array.from(node.childNodes);
    if (node.children && node.children.length) return Array.from(node.children);
    return [];
  }

  function isElementNode(node) {
    if (!node || typeof node !== 'object') return false;
    if (typeof node.nodeType === 'number') return node.nodeType === 1;
    return typeof node.tagName === 'string' && node.tagName.length > 0;
  }

  function isTextNode(node) {
    if (typeof node === 'string') return true;
    if (!node || typeof node !== 'object') return false;
    if (typeof node.nodeType === 'number') return node.nodeType === 3;
    return false;
  }

  function getNodeText(node) {
    if (typeof node === 'string') return node;
    if (!node) return '';
    return String(node.nodeValue ?? node.textContent ?? '');
  }

  function getAttr(el, name) {
    if (!el) return '';
    if (typeof el.getAttribute === 'function') {
      const val = el.getAttribute(name);
      return val == null ? '' : String(val);
    }
    return '';
  }

  function hasAttr(el, name) {
    if (!el) return false;
    if (typeof el.hasAttribute === 'function') return Boolean(el.hasAttribute(name));
    return getAttr(el, name) !== '';
  }

  function matchesSel(el, sel) {
    if (!el || typeof el.matches !== 'function') return false;
    try { return Boolean(el.matches(sel)); } catch { return false; }
  }

  function closestSel(el, sel) {
    if (!el || typeof el.closest !== 'function') return null;
    try { return el.closest(sel); } catch { return null; }
  }

  function queryAll(root, sel) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    try { return Array.from(root.querySelectorAll(sel)); } catch { return []; }
  }

  function queryOne(root, sel) {
    if (!root || typeof root.querySelector !== 'function') return null;
    try { return root.querySelector(sel); } catch { return null; }
  }

  function appendChildSafe(parent, child) {
    if (!parent || !child) return;
    if (typeof parent.appendChild === 'function') parent.appendChild(child);
    else if (typeof parent.append === 'function') parent.append(child);
  }

  function buildStylesheet() {
    return `
      [${GHOST_ACTIVE_ATTR}="true"]{position:relative}
      [${GHOST_ACTIVE_ATTR}="true"] > :not([contenteditable="true"]):not([${POWERTOOLS_ROOT_ATTR}]).pointer-events-none,
      [${GHOST_ACTIVE_ATTR}="true"] :not([contenteditable="true"]):not([${POWERTOOLS_ROOT_ATTR}]):is([class*="placeholder"],[data-placeholder],.lexical-placeholder){opacity:0!important}
      [${GHOST_ACTIVE_ATTR}="true"] [contenteditable="true"][data-placeholder]::before,
      [${GHOST_ACTIVE_ATTR}="true"] [contenteditable="true"]::before,
      [${GHOST_ACTIVE_ATTR}="true"] [data-placeholder]::after{opacity:0!important;content:none!important}
      .agy-beta-ghost-overlay{position:absolute;inset:0;pointer-events:none;user-select:none;color:var(--placeholder,var(--muted-foreground,#8e8e93));opacity:0.78;overflow:hidden;white-space:pre-wrap;word-break:break-word;z-index:1;box-sizing:border-box}
      .agy-beta-ghost-overlay[data-agy-ghost-phase="loading"]{white-space:nowrap;text-overflow:ellipsis;animation:agy-ghost-breathe 1.8s ease-in-out infinite}
      .agy-beta-ghost-overlay[data-agy-ghost-phase="loading"] .agy-beta-ghost-label{transition:opacity 150ms ease}
      .agy-beta-ghost-overlay[data-agy-ghost-phase="ready"]{animation:agy-ghost-enter 140ms ease-out}
      .agy-beta-ghost-overlay .agy-ghost-tab{display:inline-block;font-size:10px;opacity:0.55;margin-left:6px;padding:0 4px;border-radius:4px;border:1px solid currentColor;line-height:1.35;font-family:inherit;font-weight:var(--agy-fw-medium,500);vertical-align:baseline}
      @keyframes agy-ghost-breathe{0%,100%{opacity:0.42}50%{opacity:0.74}}
      @keyframes agy-ghost-enter{from{opacity:0}to{opacity:0.78}}
      @media (prefers-reduced-motion: reduce){.agy-beta-ghost-overlay[data-agy-ghost-phase="loading"],.agy-beta-ghost-overlay[data-agy-ghost-phase="ready"]{animation:none!important}.agy-beta-ghost-overlay[data-agy-ghost-phase="loading"]{opacity:0.56}}
    `;
  }

  function hashText(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function mountBetaAi(env = {}) {
    const doc = env.document || globalThis.document;
    const win = env.window || globalThis;
    const getOptions = typeof env.options === 'function' ? env.options : () => ({});
    const getCurrentId = typeof env.currentId === 'function' ? env.currentId : () => '';
    const getIsTurnRunning = typeof env.isTurnRunning === 'function' ? env.isTurnRunning : () => false;
    const subscribe = typeof env.subscribe === 'function' ? env.subscribe : () => () => {};
    const request = typeof env.request === 'function' ? env.request : async () => ({ ok: false, error: 'request unavailable' });
    const uiText = typeof env.uiText === 'function'
      ? env.uiText
      : (zh, en) => (getOptions()?.language === 'en' ? en : zh);

    let disposed = false;
    let reqSeq = 0;
    const scheduleTimeout = (fn, ms) => (typeof win?.setTimeout === 'function' ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
    const cancelTimeout = id => {
      if (id === null || id === undefined) return;
      if (typeof win?.clearTimeout === 'function') win.clearTimeout(id);
      else clearTimeout(id);
    };

    // Style injection
    let styleEl = null;
    if (doc?.head && typeof doc.createElement === 'function') {
      styleEl = doc.createElement('style');
      styleEl.setAttribute(STYLE_ATTR, '');
      styleEl.textContent = buildStylesheet();
      appendChildSafe(doc.head, styleEl);
    }

    let activePredictReq = null; // { reqId, convKey, conversationId, turnId, aborted }

    function nextReqId() {
      reqSeq += 1;
      return `pred-${Date.now().toString(36)}-${reqSeq}`;
    }

    function sendPredictAbort(reqId) {
      if (!reqId) return;
      try {
        const res = request('beta.abortPredict', { reqId }, 5000);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {}
    }

    function getNormalizedOptions() {
      const raw = getOptions() || {};
      return {
        enabled: raw.enabled !== false,
        language: typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : 'zh-CN',
        betaComposerPredict: Boolean(raw.betaComposerPredict),
        betaAiModel: String(raw.betaAiModel || ''),
        betaAiPredictModel: String(raw.betaAiPredictModel || '')
      };
    }

    const wasRunningByConv = new Map();
    const turnStateByKey = new Map(); // `${convKey}\0${turnId}` -> { suggestion, dismissedByEscape, failedAt, configKey }
    let lastConversationKey = '';
    let lastConvSwitchAt = 0;
    let lastExternalTabKeyAt = 0;
    let isComposing = false;
    let activeGhost = null; // { phase, suggestion, conversationId, turnId, editor, container, overlay, labelSpan }
    let loadingGraceTimer = null;
    let loadingRotateTimer = null;
    let loadingFadeTimer = null;
    let lastLoadingPhraseIdx = -1;

    function predictConfigKey(opts) {
      return `${opts.language}|${opts.betaAiPredictModel || ''}|${opts.betaAiModel || ''}`;
    }

    function turnStateKey(convKey, turnId) {
      return `${convKey}\0${turnId}`;
    }

    function turnStateGet(key) {
      if (!turnStateByKey.has(key)) return null;
      const val = turnStateByKey.get(key);
      turnStateByKey.delete(key);
      turnStateByKey.set(key, val);
      return val;
    }

    function turnStateSet(key, entry) {
      turnStateByKey.delete(key);
      turnStateByKey.set(key, entry);
      while (turnStateByKey.size > TURN_STATE_LIMIT) {
        const oldest = turnStateByKey.keys().next().value;
        if (oldest === undefined) break;
        turnStateByKey.delete(oldest);
      }
    }

    function clearLoadingTimers() {
      if (loadingGraceTimer !== null) {
        cancelTimeout(loadingGraceTimer);
        loadingGraceTimer = null;
      }
      if (loadingRotateTimer !== null) {
        cancelTimeout(loadingRotateTimer);
        loadingRotateTimer = null;
      }
      if (loadingFadeTimer !== null) {
        cancelTimeout(loadingFadeTimer);
        loadingFadeTimer = null;
      }
    }

    function pickNextLoadingPhrase() {
      const count = PREDICT_LOADING_PHRASES.length;
      let idx = Math.floor(Math.random() * count);
      if (idx < 0 || idx >= count) idx = 0;
      if (count > 1 && idx === lastLoadingPhraseIdx) {
        idx = (idx + 1 + Math.floor(Math.random() * (count - 1))) % count;
      }
      lastLoadingPhraseIdx = idx;
      const pair = PREDICT_LOADING_PHRASES[idx];
      return uiText(pair[0], pair[1]);
    }

    function isEditorEmpty(editor) {
      if (!editor) return false;
      if (queryOne(editor, '.agy-inline-img-chip, [data-lexical-decorator="true"], img')) return false;
      const card = closestSel(editor, '.surface-composer-card');
      if (card) {
        if (getAttr(card, 'data-agy-convo-drop-target') === '1') return false;
        if (queryOne(card, '.agy-inline-img-chip, [data-testid*="attachment"], [data-testid="user-message-media-scroll"] img')) return false;
      }
      return !String(editor.textContent || '').replace(EMPTY_ZERO_WIDTH_RE, '').trim();
    }

    function isValidMainComposer(el) {
      if (!el || !isElementNode(el)) return false;
      if (getAttr(el, 'contenteditable') !== 'true') return false;
      if (closestSel(el, COMPOSER_EXCLUDED_ANCESTOR)) return false;
      return true;
    }

    function findMainComposer() {
      const convView = queryOne(doc, '[data-testid="conversation-view"]');
      const searchRoots = convView ? [convView, doc] : [doc];
      for (const root of searchRoots) {
        if (!root) continue;
        for (const el of queryAll(root, '[data-testid="agent-input-box"] [contenteditable="true"]')) {
          if (isValidMainComposer(el)) return el;
        }
        for (const el of queryAll(root, '.surface-composer-card [contenteditable="true"][role="textbox"]')) {
          if (isValidMainComposer(el)) return el;
        }
        for (const el of queryAll(root, '.surface-composer-card [contenteditable="true"]')) {
          if (isValidMainComposer(el)) return el;
        }
      }
      return null;
    }

    function abortInFlightPredict() {
      clearLoadingTimers();
      if (!activePredictReq) return;
      const reqState = activePredictReq;
      reqState.aborted = true;
      activePredictReq = null;
      if (reqState.started) sendPredictAbort(reqState.reqId);
    }

    function clearGhostOverlay() {
      clearLoadingTimers();
      if (!activeGhost) return;
      try { activeGhost.container?.removeAttribute?.(GHOST_ACTIVE_ATTR); } catch {}
      try { activeGhost.overlay?.remove?.(); } catch {}
      activeGhost = null;
    }

    function dismissGhostAndAbort() {
      clearGhostOverlay();
      abortInFlightPredict();
    }

    function syncGhostOverlayTypography(editor, overlay) {
      if (!editor || !overlay || !overlay.style) return;
      try {
        const cs = win?.getComputedStyle?.(editor);
        if (!cs) return;
        const props = [
          'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
          'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'
        ];
        for (const prop of props) {
          if (cs[prop]) overlay.style[prop] = cs[prop];
        }
      } catch {}
    }

    function mountLoadingOverlay(editor, conversationId, turnId, phrase) {
      clearGhostOverlay();
      if (!editor || !editor.isConnected || !isEditorEmpty(editor) || isComposing) return false;
      const container = editor.parentElement || editor;
      if (!container) return false;

      container.setAttribute(GHOST_ACTIVE_ATTR, 'true');

      const overlay = doc.createElement('div');
      overlay.setAttribute(POWERTOOLS_ROOT_ATTR, 'beta-ghost');
      overlay.setAttribute('data-testid', 'agy-composer-ghost-text');
      overlay.setAttribute('data-agy-ghost-phase', 'loading');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.className = 'agy-beta-ghost-overlay';

      const labelSpan = doc.createElement('span');
      labelSpan.className = 'agy-beta-ghost-label';
      labelSpan.textContent = phrase;

      appendChildSafe(overlay, labelSpan);
      syncGhostOverlayTypography(editor, overlay);

      if (container !== editor && typeof container.insertBefore === 'function') {
        container.insertBefore(overlay, editor.nextSibling || null);
      } else {
        appendChildSafe(container, overlay);
      }

      activeGhost = {
        phase: 'loading',
        suggestion: '',
        conversationId,
        turnId,
        editor,
        container,
        overlay,
        labelSpan
      };
      return true;
    }

    function scheduleLoadingRotation(reqState) {
      if (loadingRotateTimer !== null) {
        cancelTimeout(loadingRotateTimer);
        loadingRotateTimer = null;
      }
      const holdMs = Math.max(0, LOADING_ROTATE_MS - LOADING_FADE_MS);
      loadingRotateTimer = scheduleTimeout(() => {
        loadingRotateTimer = null;
        if (disposed || reqState.aborted || activePredictReq !== reqState) return;
        if (!activeGhost || activeGhost.phase !== 'loading' || !activeGhost.labelSpan) return;
        const liveEditor = activeGhost.editor?.isConnected ? activeGhost.editor : findMainComposer();
        if (!liveEditor || !isEditorEmpty(liveEditor) || isComposing) {
          clearGhostOverlay();
          return;
        }
        const nextPhrase = pickNextLoadingPhrase();
        const label = activeGhost.labelSpan;
        if (label.style) label.style.opacity = '0';
        if (loadingFadeTimer !== null) cancelTimeout(loadingFadeTimer);
        loadingFadeTimer = scheduleTimeout(() => {
          loadingFadeTimer = null;
          if (disposed || reqState.aborted || activePredictReq !== reqState) return;
          if (!activeGhost || activeGhost.phase !== 'loading' || activeGhost.labelSpan !== label) return;
          label.textContent = nextPhrase;
          if (label.style) label.style.opacity = '';
          scheduleLoadingRotation(reqState);
        }, LOADING_FADE_MS);
      }, holdMs);
    }

    function mountGhostOverlay(editor, suggestion, conversationId, turnId) {
      clearGhostOverlay();
      if (!editor || !editor.isConnected || !isEditorEmpty(editor) || isComposing) return;
      const container = editor.parentElement || editor;
      if (!container) return;

      container.setAttribute(GHOST_ACTIVE_ATTR, 'true');

      const overlay = doc.createElement('div');
      overlay.setAttribute(POWERTOOLS_ROOT_ATTR, 'beta-ghost');
      overlay.setAttribute('data-testid', 'agy-composer-ghost-text');
      overlay.setAttribute('data-agy-ghost-phase', 'ready');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.className = 'agy-beta-ghost-overlay';

      const labelSpan = doc.createElement('span');
      labelSpan.className = 'agy-beta-ghost-label';
      labelSpan.textContent = suggestion;

      const tabKbd = doc.createElement('kbd');
      tabKbd.className = 'agy-ghost-tab';
      tabKbd.textContent = 'Tab';

      appendChildSafe(overlay, labelSpan);
      appendChildSafe(overlay, tabKbd);
      syncGhostOverlayTypography(editor, overlay);

      if (container !== editor && typeof container.insertBefore === 'function') {
        container.insertBefore(overlay, editor.nextSibling || null);
      } else {
        appendChildSafe(container, overlay);
      }

      activeGhost = {
        phase: 'ready',
        suggestion,
        conversationId,
        turnId,
        editor,
        container,
        overlay,
        labelSpan
      };
    }

    function extractCleanText(node, skip) {
      if (!node) return '';
      if (isTextNode(node)) return getNodeText(node);
      if (!isElementNode(node)) return '';
      const tag = String(node.tagName || '').toUpperCase();
      if (SKIP_TAGS.has(tag) || tag === 'BUTTON' || hasAttr(node, POWERTOOLS_ROOT_ATTR) || skip?.(node)) return '';
      const kids = getChildrenList(node);
      if (!kids.length) return String(node.textContent || '');
      const parts = [];
      for (const child of kids) {
        const chunk = extractCleanText(child, skip);
        if (chunk) parts.push(chunk);
      }
      return parts.join(BLOCK_TAGS.has(tag) ? '\n' : '');
    }

    function extractAssistantText(responseEl) {
      const plannerSel = '[data-testid="planner-response-text"]';
      const collapsibleSel = '[data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], [data-testid="worked-for-collapsible"]';
      const skipSel = [
        collapsibleSel,
        '[data-testid="thinking-block"]',
        '[data-testid="thinking-container"]',
        '[data-testid="step-plan"]',
        '[data-testid="tool-output"]',
        '[data-testid="command-output"]',
        '[data-testid="cascade-system-message-toolbar"]'
      ].join(', ');
      const boundarySel = `${skipSel}, ${plannerSel}, [data-testid="agent-response"], [data-testid="user-input-step"], .surface-composer-card`;
      const excluded = new Set();
      const triggers = new Set(queryAll(responseEl, collapsibleSel));
      const commandTriggerSel = 'button[aria-expanded], [role="button"][aria-expanded]';
      for (const label of queryAll(responseEl, 'span.truncate[title]')) {
        const trigger = closestSel(label, commandTriggerSel);
        if (trigger && responseEl.contains(trigger)) triggers.add(trigger);
      }
      for (const trigger of triggers) {
        excluded.add(trigger);
        const controls = getAttr(trigger, 'aria-controls').split(/\s+/).filter(Boolean);
        const bodies = controls.length ? queryAll(responseEl, '[id]').filter(node => controls.includes(getAttr(node, 'id'))) : [];
        if (bodies.length) {
          for (const body of bodies) excluded.add(body);
          continue;
        }
        // Older clients place the body next to the trigger or its header, even when closed.
        const header = trigger.parentElement;
        const body = trigger.nextElementSibling || (header && header !== responseEl &&
          queryAll(header, collapsibleSel).length === 1 && !queryOne(header, plannerSel) && header.nextElementSibling);
        if (!body || matchesSel(body, boundarySel)) continue;
        if (body.parentElement === responseEl && queryOne(body, plannerSel)) continue;
        excluded.add(body);
      }
      const skip = node => excluded.has(node) || matchesSel(node, skipSel);
      const plannerNodes = queryAll(responseEl, plannerSel).filter(node => {
        for (let el = node; el && el !== responseEl; el = el.parentElement) {
          if (skip(el) || hasAttr(el, POWERTOOLS_ROOT_ATTR)) return false;
        }
        return true;
      });
      const text = plannerNodes.length
        ? plannerNodes.map(node => extractCleanText(node, skip).trim()).filter(Boolean).join('\n\n')
        : extractCleanText(responseEl, skip).replace(/\n{3,}/g, '\n\n').trim();
      return text.slice(0, 1600);
    }

    function extractRecentTurns() {
      const scope = queryOne(doc, '[data-testid="conversation-view"]') || doc;
      if (!scope) return { turns: [], stepCount: 0 };
      const steps = queryAll(scope, '[data-testid="user-input-step"], [data-testid="agent-response"]')
        .filter(el => !closestSel(el, `[${POWERTOOLS_ROOT_ATTR}], [data-testid="subagent-tab-conversation"]`));

      const pairs = [];
      let current = null;
      for (const step of steps) {
        const testId = getAttr(step, 'data-testid');
        if (testId === 'user-input-step') {
          if (current && (current.user || current.assistant)) pairs.push(current);
          const bubble = queryOne(step, '[data-testid="user-message-bubble"]') || step;
          const userText = extractCleanText(bubble).replace(/\n{3,}/g, '\n\n').trim().slice(0, 1200);
          current = { user: userText, assistant: '' };
        } else if (testId === 'agent-response') {
          const assistantText = extractAssistantText(step);
          if (!current) current = { user: '', assistant: assistantText };
          else current.assistant = current.assistant ? `${current.assistant}\n${assistantText}`.trim() : assistantText;
        }
      }
      if (current && (current.user || current.assistant)) pairs.push(current);
      const nonEmpty = pairs.filter(p => p.user || p.assistant);
      return { turns: nonEmpty.slice(-2), stepCount: steps.length };
    }

    function getCurrentTurnSnapshot() {
      const { turns, stepCount } = extractRecentTurns();
      if (!turns.length) return null;
      const latest = turns[turns.length - 1];
      const turnId = `t${stepCount}-${hashText(`${latest.user}\0${latest.assistant}`)}`;
      return { turns, stepCount, turnId };
    }

    function restoreCachedGhostIfAvailable(editor, opts) {
      if (!editor || !editor.isConnected || !isEditorEmpty(editor) || isComposing) return false;
      if (!opts.enabled || !opts.betaComposerPredict || getIsTurnRunning()) return false;
      const convId = String(getCurrentId() || '');
      const convKey = convId || '__default__';
      const snap = getCurrentTurnSnapshot();
      if (!snap) return false;
      const entry = turnStateGet(turnStateKey(convKey, snap.turnId));
      if (!entry || entry.dismissedByEscape || !entry.suggestion) return false;
      if (entry.configKey !== predictConfigKey(opts)) return false;
      if (
        activeGhost &&
        activeGhost.phase === 'ready' &&
        activeGhost.editor === editor &&
        activeGhost.suggestion === entry.suggestion &&
        activeGhost.turnId === snap.turnId
      ) {
        return true;
      }
      mountGhostOverlay(editor, entry.suggestion, convId, snap.turnId);
      return true;
    }

    function triggerPrediction(convId, convKey, opts, source = 'turn-end', precomputed = null) {
      const editor = precomputed?.editor || findMainComposer();
      if (!editor || !isEditorEmpty(editor) || isComposing) return;

      let turns = precomputed?.turns;
      let turnId = precomputed?.turnId;
      if (!turns || !turnId) {
        const snap = getCurrentTurnSnapshot();
        if (!snap) return;
        turns = snap.turns;
        turnId = snap.turnId;
      }

      const configKey = precomputed?.configKey || predictConfigKey(opts);
      if (
        activePredictReq &&
        activePredictReq.convKey === convKey &&
        activePredictReq.turnId === turnId &&
        !activePredictReq.aborted
      ) {
        return;
      }

      abortInFlightPredict();
      if (activeGhost?.phase === 'loading') {
        clearGhostOverlay();
      }
      const reqId = nextReqId();
      const reqState = { reqId, convKey, conversationId: convId, turnId, source, configKey, aborted: false };
      activePredictReq = reqState;

      loadingGraceTimer = scheduleTimeout(() => {
        loadingGraceTimer = null;
        if (disposed || reqState.aborted || activePredictReq !== reqState) return;
        const liveOpts = getNormalizedOptions();
        if (!liveOpts.enabled || !liveOpts.betaComposerPredict || getIsTurnRunning()) return;
        const curId = String(getCurrentId() || '');
        const curKey = curId || '__default__';
        if (curKey !== convKey) return;
        const liveEditor = findMainComposer();
        if (!liveEditor || !isEditorEmpty(liveEditor) || isComposing) return;
        const phrase = pickNextLoadingPhrase();
        if (mountLoadingOverlay(liveEditor, convId, turnId, phrase)) {
          scheduleLoadingRotation(reqState);
        }
      }, LOADING_GRACE_MS);

      Promise.resolve()
        .then(() => {
          if (reqState.aborted) return;
          reqState.started = true;
          return request('beta.predictIntent', {
            reqId,
            conversationId: convId,
            turnId,
            turns,
            language: opts.language || ''
          }, PREDICT_TIMEOUT_MS);
        })
        .then(res => {
          if (activePredictReq === reqState) {
            activePredictReq = null;
            clearLoadingTimers();
          }
          if (disposed || reqState.aborted) return;
          const liveOpts = getNormalizedOptions();
          const curId = String(getCurrentId() || '');
          const curKey = curId || '__default__';
          if (!liveOpts.enabled || !liveOpts.betaComposerPredict || curKey !== convKey || getIsTurnRunning()) {
            if (activeGhost?.phase === 'loading') clearGhostOverlay();
            return;
          }
          if (!res?.ok) {
            if (activeGhost?.phase === 'loading') clearGhostOverlay();
            if (!res?.aborted) {
              const key = turnStateKey(convKey, turnId);
              const existing = turnStateGet(key);
              turnStateSet(key, {
                suggestion: existing?.suggestion || '',
                dismissedByEscape: Boolean(existing?.dismissedByEscape),
                failedAt: Date.now(),
                configKey
              });
            }
            return;
          }
          const suggestion = !res.skipped && typeof res.suggestion === 'string' ? res.suggestion.trim() : '';
          if (!suggestion) {
            if (activeGhost?.phase === 'loading') clearGhostOverlay();
            return;
          }
          const key = turnStateKey(convKey, turnId);
          const existing = turnStateGet(key);
          if (existing?.dismissedByEscape) {
            if (activeGhost?.phase === 'loading') clearGhostOverlay();
            return;
          }
          turnStateSet(key, {
            suggestion,
            dismissedByEscape: false,
            failedAt: 0,
            configKey
          });
          const liveEditor = findMainComposer();
          if (!liveEditor || !isEditorEmpty(liveEditor) || isComposing) {
            if (activeGhost?.phase === 'loading') clearGhostOverlay();
            return;
          }
          mountGhostOverlay(liveEditor, suggestion, convId, turnId);
        })
        .catch(err => {
          if (activePredictReq === reqState) {
            activePredictReq = null;
            clearLoadingTimers();
          }
          if (disposed || reqState.aborted) return;
          if (activeGhost?.phase === 'loading' && activeGhost.turnId === turnId) {
            clearGhostOverlay();
          }
          if (err?.name === 'AbortError') return;
          const key = turnStateKey(convKey, turnId);
          const existing = turnStateGet(key);
          turnStateSet(key, {
            suggestion: existing?.suggestion || '',
            dismissedByEscape: Boolean(existing?.dismissedByEscape),
            failedAt: Date.now(),
            configKey
          });
        });
    }

    function maybeTriggerOrRestorePrediction(convId, convKey, opts, source) {
      const editor = findMainComposer();
      if (!editor || !isEditorEmpty(editor) || isComposing) return;
      if (!opts.enabled || !opts.betaComposerPredict || getIsTurnRunning()) return;

      const snap = getCurrentTurnSnapshot();
      if (!snap) return;

      const { turns, turnId } = snap;
      const configKey = predictConfigKey(opts);
      const key = turnStateKey(convKey, turnId);
      const entry = turnStateGet(key);

      if (entry) {
        if (entry.dismissedByEscape) return;
        if (entry.suggestion && entry.configKey === configKey) {
          if (
            !(activeGhost &&
              activeGhost.phase === 'ready' &&
              activeGhost.editor === editor &&
              activeGhost.suggestion === entry.suggestion &&
              activeGhost.turnId === turnId)
          ) {
            mountGhostOverlay(editor, entry.suggestion, convId, turnId);
          }
          return;
        }
        if (entry.failedAt && Date.now() - entry.failedAt < PREDICT_FAIL_COOLDOWN_MS && entry.configKey === configKey) {
          return;
        }
      }

      if (
        activePredictReq &&
        activePredictReq.convKey === convKey &&
        activePredictReq.turnId === turnId &&
        !activePredictReq.aborted
      ) {
        return;
      }

      triggerPrediction(convId, convKey, opts, source, { editor, turns, turnId, configKey });
    }

    function syncComposerPredict(opts) {
      if (!opts.enabled || !opts.betaComposerPredict) {
        dismissGhostAndAbort();
        turnStateByKey.clear();
        wasRunningByConv.clear();
        return;
      }

      const convId = String(getCurrentId() || '');
      const convKey = convId || '__default__';
      const running = Boolean(getIsTurnRunning());

      if (lastConversationKey && lastConversationKey !== convKey) {
        dismissGhostAndAbort();
        lastConvSwitchAt = Date.now();
      }
      lastConversationKey = convKey;

      const prevRunning = Boolean(wasRunningByConv.get(convKey));
      wasRunningByConv.delete(convKey);
      wasRunningByConv.set(convKey, running);
      if (wasRunningByConv.size > 64) {
        const oldest = wasRunningByConv.keys().next().value;
        if (oldest !== undefined) wasRunningByConv.delete(oldest);
      }

      if (running) {
        dismissGhostAndAbort();
        return;
      }

      if (activeGhost) {
        const editor = activeGhost.editor?.isConnected ? activeGhost.editor : findMainComposer();
        if (!editor || !isEditorEmpty(editor) || isComposing) {
          dismissGhostAndAbort();
        }
      }

      if (prevRunning && !running) {
        maybeTriggerOrRestorePrediction(convId, convKey, opts, 'turn-end');
        return;
      }

      if (!activeGhost && !activePredictReq) {
        const editor = findMainComposer();
        if (editor && isEditorEmpty(editor) && !isComposing) {
          restoreCachedGhostIfAvailable(editor, opts);
        }
      }
    }

    function isNodeInside(container, target) {
      if (!container || !target) return false;
      if (container === target) return true;
      if (typeof container.contains === 'function') return Boolean(container.contains(target));
      for (let cur = target; cur; cur = cur.parentElement) {
        if (cur === container) return true;
      }
      return false;
    }

    function insertTextIntoComposer(editor, text) {
      let inserted = false;
      if (typeof doc?.execCommand === 'function') {
        try {
          inserted = Boolean(doc.execCommand('insertText', false, text));
        } catch {
          inserted = false;
        }
      }
      if (!inserted && typeof editor.dispatchEvent === 'function') {
        const InputEventCtor = win?.InputEvent || globalThis.InputEvent;
        let evt = null;
        if (typeof InputEventCtor === 'function') {
          try {
            evt = new InputEventCtor('beforeinput', {
              inputType: 'insertText',
              data: text,
              bubbles: true,
              cancelable: true
            });
          } catch {
            evt = null;
          }
        }
        if (!evt) {
          evt = {
            type: 'beforeinput',
            inputType: 'insertText',
            data: text,
            bubbles: true,
            cancelable: true
          };
        }
        editor.dispatchEvent(evt);
      }
      if (!inserted && isEditorEmpty(editor) && typeof env.adapter?.setComposerText === 'function') {
        try {
          const target = closestSel(editor, '.surface-composer-card') || editor;
          env.adapter.setComposerText(target, text);
        } catch {}
      }
    }

    function onDocumentKeyDown(event) {
      if (disposed || !event) return;
      const editor = (activeGhost?.editor?.isConnected ? activeGhost.editor : null) || findMainComposer();

      if (event.key === 'Tab' && event.isTrusted !== false) {
        const fromInside = editor && (isNodeInside(editor, event.target) || isNodeInside(editor, doc?.activeElement));
        if (!fromInside) {
          lastExternalTabKeyAt = Date.now();
        }
      }

      if (!activeGhost && !activePredictReq) return;
      if (!editor) return;

      const focusedInEditor = isNodeInside(editor, doc?.activeElement) || isNodeInside(editor, event.target);

      if (event.key === 'Escape' && (activeGhost || activePredictReq) && focusedInEditor) {
        const convId = String(getCurrentId() || '');
        const convKey = convId || '__default__';
        const turnId = activeGhost?.turnId || activePredictReq?.turnId || getCurrentTurnSnapshot()?.turnId || '';
        const opts = getNormalizedOptions();
        if (turnId) {
          const key = turnStateKey(convKey, turnId);
          const existing = turnStateGet(key);
          turnStateSet(key, {
            suggestion: existing?.suggestion || (activeGhost?.phase === 'ready' ? activeGhost.suggestion : ''),
            dismissedByEscape: true,
            failedAt: existing?.failedAt || 0,
            configKey: existing?.configKey || predictConfigKey(opts)
          });
        }
        dismissGhostAndAbort();
        return;
      }

      if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.isComposing &&
        event.keyCode !== 229 &&
        !isComposing &&
        activeGhost &&
        activeGhost.phase === 'ready' &&
        activeGhost.suggestion &&
        isNodeInside(editor, doc?.activeElement) &&
        isEditorEmpty(editor)
      ) {
        event.preventDefault?.();
        event.stopPropagation?.();
        const text = activeGhost.suggestion;
        clearGhostOverlay();
        insertTextIntoComposer(editor, text);
      }
    }

    function onDocumentBeforeInput(event) {
      if (disposed) return;
      const editor = (activeGhost?.editor?.isConnected ? activeGhost.editor : null) || findMainComposer();
      if (!editor) return;
      if (event?.target && !isNodeInside(editor, event.target)) return;
      const inputType = String(event?.inputType || '');
      if (inputType.startsWith('delete') && isEditorEmpty(editor)) return;
      if (!isEditorEmpty(editor) || !inputType || !inputType.startsWith('delete')) {
        dismissGhostAndAbort();
      }
    }

    function onDocumentInput(event) {
      if (disposed) return;
      const editor = (activeGhost?.editor?.isConnected ? activeGhost.editor : null) || findMainComposer();
      if (!editor) return;
      const inEditor = !event?.target || isNodeInside(editor, event.target);
      if (!inEditor && isEditorEmpty(editor)) return;

      if (!isEditorEmpty(editor)) {
        dismissGhostAndAbort();
        return;
      }

      if (isComposing) {
        dismissGhostAndAbort();
        return;
      }

      const opts = getNormalizedOptions();
      if (!opts.enabled || !opts.betaComposerPredict || getIsTurnRunning()) {
        dismissGhostAndAbort();
        return;
      }
      restoreCachedGhostIfAvailable(editor, opts);
    }

    function onDocumentPaste(event) {
      if (disposed) return;
      const editor = (activeGhost?.editor?.isConnected ? activeGhost.editor : null) || findMainComposer();
      if (!editor) return;
      if (!event?.target || isNodeInside(editor, event.target)) {
        dismissGhostAndAbort();
      }
    }

    function onDocumentPointerDown(event) {
      if (disposed || !event) return;
      if (event.isTrusted === false) return;
      if (event.button != null && event.button !== 0) return;
      const opts = getNormalizedOptions();
      if (!opts.enabled || !opts.betaComposerPredict || getIsTurnRunning() || isComposing) return;
      const editor = findMainComposer();
      if (!editor || !isEditorEmpty(editor)) return;
      if (!isNodeInside(editor, event.target)) return;
      const convId = String(getCurrentId() || '');
      const convKey = convId || '__default__';
      maybeTriggerOrRestorePrediction(convId, convKey, opts, 'user-focus');
    }

    function onDocumentFocusIn(event) {
      if (disposed || !event || event.isTrusted === false) return;
      const opts = getNormalizedOptions();
      if (!opts.enabled || !opts.betaComposerPredict || getIsTurnRunning() || isComposing) return;
      const editor = findMainComposer();
      if (!editor || !isEditorEmpty(editor)) return;
      if (!isNodeInside(editor, event.target)) return;
      const now = Date.now();
      if (now - lastConvSwitchAt <= 350) return;
      if (now - lastExternalTabKeyAt > 150) return;
      const convId = String(getCurrentId() || '');
      const convKey = convId || '__default__';
      maybeTriggerOrRestorePrediction(convId, convKey, opts, 'user-focus');
    }

    function onDocumentFocusOut(event) {
      if (disposed || !event) return;
      if (!activePredictReq || activePredictReq.source !== 'user-focus') return;
      const editor = (activeGhost?.editor?.isConnected ? activeGhost.editor : null) || findMainComposer();
      if (!editor) {
        dismissGhostAndAbort();
        return;
      }
      if (event.target && !isNodeInside(editor, event.target)) return;
      if (event.relatedTarget && isNodeInside(editor, event.relatedTarget)) return;
      dismissGhostAndAbort();
    }

    function onCompositionStart(event) {
      if (disposed) return;
      const editor = (activeGhost?.editor?.isConnected ? activeGhost.editor : null) || findMainComposer();
      if (!editor || !event?.target || isNodeInside(editor, event.target)) {
        isComposing = true;
        dismissGhostAndAbort();
      }
    }

    function onCompositionEnd() {
      isComposing = false;
    }

    doc?.addEventListener?.('keydown', onDocumentKeyDown, true);
    doc?.addEventListener?.('beforeinput', onDocumentBeforeInput, true);
    doc?.addEventListener?.('input', onDocumentInput, true);
    doc?.addEventListener?.('paste', onDocumentPaste, true);
    doc?.addEventListener?.('pointerdown', onDocumentPointerDown, true);
    doc?.addEventListener?.('focusin', onDocumentFocusIn, true);
    doc?.addEventListener?.('focusout', onDocumentFocusOut, true);
    doc?.addEventListener?.('compositionstart', onCompositionStart, true);
    doc?.addEventListener?.('compositionend', onCompositionEnd, true);

    function sync() {
      if (disposed) return;
      const opts = getNormalizedOptions();
      syncComposerPredict(opts);
    }

    const unsubStore = subscribe(() => {
      if (!disposed) sync();
    });

    function dispose() {
      if (disposed) return;
      disposed = true;

      try { unsubStore?.(); } catch {}

      doc?.removeEventListener?.('keydown', onDocumentKeyDown, true);
      doc?.removeEventListener?.('beforeinput', onDocumentBeforeInput, true);
      doc?.removeEventListener?.('input', onDocumentInput, true);
      doc?.removeEventListener?.('paste', onDocumentPaste, true);
      doc?.removeEventListener?.('pointerdown', onDocumentPointerDown, true);
      doc?.removeEventListener?.('focusin', onDocumentFocusIn, true);
      doc?.removeEventListener?.('focusout', onDocumentFocusOut, true);
      doc?.removeEventListener?.('compositionstart', onCompositionStart, true);
      doc?.removeEventListener?.('compositionend', onCompositionEnd, true);

      dismissGhostAndAbort();
      for (const el of queryAll(doc, `[${POWERTOOLS_ROOT_ATTR}="beta-ghost"], [data-testid="agy-composer-ghost-text"]`)) {
        el.remove?.();
      }
      for (const el of queryAll(doc, `[${GHOST_ACTIVE_ATTR}]`)) {
        el.removeAttribute?.(GHOST_ACTIVE_ATTR);
      }

      // Remove injected stylesheet
      styleEl?.remove?.();
      styleEl = null;

      wasRunningByConv.clear();
      turnStateByKey.clear();
    }

    // Initial sync
    sync();

    return { sync, dispose };
  }

  globalThis.__agyBetaAi = { mountBetaAi };
})();
