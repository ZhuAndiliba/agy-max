(() => {
  'use strict';

  // =========================================================================
  // 1. Pure Notification Queue, Routing & Badge Logic (Unit-Testable)
  // =========================================================================

  const MAX_VISIBLE_CARDS = 3;
  const MAX_OVERFLOW_CARDS = 20;

  const SEVERITY_META = Object.freeze({
    info: { mood: 'idle', color: 'var(--pet-accent)', defaultDurationMs: 12000 },
    happy: { mood: 'happy', color: 'var(--pet-emerald)', defaultDurationMs: 12000 },
    success: { mood: 'happy', color: 'var(--pet-emerald)', defaultDurationMs: 12000 },
    waiting: { mood: 'waiting', color: 'var(--pet-amber)', defaultDurationMs: 18000 },
    alert: { mood: 'alert', color: 'var(--pet-coral)', defaultDurationMs: 22000 },
    error: { mood: 'alert', color: 'var(--pet-coral)', defaultDurationMs: 22000 },
  });

  function classifyHostBadge(item) {
    const hostStr = String(item?.host || item?.hostName || '').trim();
    const kindHint = String(item?.hostType || item?.kind || item?.runtime || hostStr).toLowerCase();

    if (kindHint.includes('colab')) {
      return {
        kind: 'colab',
        label: 'Colab',
        className: 'pet-host-colab',
        display: hostStr ? `Colab · ${hostStr}` : 'Colab',
      };
    }
    if (kindHint.includes('wsl')) {
      return {
        kind: 'wsl',
        label: 'WSL',
        className: 'pet-host-wsl',
        display: hostStr ? `WSL · ${hostStr}` : 'WSL',
      };
    }
    if (kindHint.includes('ssh') || (hostStr && !/^(local|localhost|127\.0\.0\.1|本机)$/i.test(hostStr))) {
      return {
        kind: 'ssh',
        label: 'SSH',
        className: 'pet-host-ssh',
        display: hostStr ? `SSH · ${hostStr}` : 'SSH',
      };
    }
    return {
      kind: 'local',
      label: '本机',
      className: 'pet-host-local',
      display: item?.windowTitle ? `本机 · ${item.windowTitle}` : '本机',
    };
  }

  function normalizeSeverity(rawSeverity, rawMood) {
    const mood = String(rawMood || '').trim().toLowerCase();
    const s = String(rawSeverity || mood || 'info').trim().toLowerCase();
    if (s === 'error' || s === 'failed' || s === 'alert') return 'alert';
    if (mood === 'waiting' || mood === 'attention' || mood === 'need_input') return 'waiting';
    if (s === 'warn' || s === 'warning') return 'alert';
    if (s === 'waiting' || s === 'attention' || s === 'need_input') return 'waiting';
    if (s === 'success' || s === 'done' || s === 'happy') return 'happy';
    return 'info';
  }

  function computeNotificationId(raw, now = Date.now()) {
    const createdAt = Number(raw?.ts || raw?.createdAt || now);
    return String(
      raw?.id
      || (raw?.ts || raw?.createdAt
        ? `ntf-${createdAt}-${String(raw?.host || 'local')}-${String(raw?.cascadeId || '')}-${String(raw?.title || '').slice(0, 24)}`
        : `ntf-${now}-${Math.random().toString(36).slice(2, 7)}`)
    );
  }

  function selectNewestNotifications(list, { maxCount = MAX_VISIBLE_CARDS, dismissedIds = null, activeIds = null } = {}) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const seen = new Set();
    const candidates = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object' || item.dismissed) continue;
      const id = computeNotificationId(item, 0);
      if (seen.has(id)) continue;
      if (dismissedIds && dismissedIds.has(id)) continue;
      if (activeIds && activeIds.has(id)) continue;
      seen.add(id);
      const ts = Number(item.ts || item.createdAt || 0);
      candidates.push({ item, ts, idx: i });
    }
    // Sort newest-first (preserve earlier array index on equal timestamps since bridge unshifts newest first)
    candidates.sort((a, b) => (b.ts - a.ts) || (a.idx - b.idx));
    // Take newest maxCount, then return oldest-to-newest so sequential push displays newest at the front/bottom
    return candidates
      .slice(0, maxCount)
      .sort((a, b) => (a.ts - b.ts) || (b.idx - a.idx))
      .map((entry) => entry.item);
  }

  function normalizeNotification(raw, now = Date.now()) {
    const severity = normalizeSeverity(raw?.severity || raw?.level, raw?.mood);
    const meta = SEVERITY_META[severity] || SEVERITY_META.info;
    const durationMs = Number(raw?.durationMs) > 0 ? Number(raw.durationMs) : meta.defaultDurationMs;
    const createdAt = Number(raw?.ts || raw?.createdAt || now);
    const id = computeNotificationId(raw, now);
    return {
      id,
      title: String(raw?.title || '旺财来报信').trim(),
      body: String(raw?.body || raw?.summary || raw?.message || '').trim(),
      host: String(raw?.host || '').trim(),
      hostType: String(raw?.hostType || raw?.kind || '').trim(),
      windowTitle: String(raw?.windowTitle || raw?.project || '').trim(),
      targetId: String(raw?.targetId || '').trim(),
      cascadeId: String(raw?.cascadeId || '').trim(),
      severity,
      mood: String(raw?.mood || meta.mood),
      color: meta.color,
      hostBadge: classifyHostBadge(raw),
      durationMs,
      remainingMs: durationMs,
      paused: false,
      hoverPaused: false,
      focusPaused: false,
      lastTickAt: now,
      createdAt,
    };
  }

  function resolveReplyTarget(notification) {
    const cascadeId = String(notification?.cascadeId || '').trim();
    if (cascadeId) {
      return {
        endpoint: '/api/conversations/send',
        placeholder: '快速回复到该窗口会话...',
        buildPayload(text) {
          return {
            cascadeId,
            targetId: notification.targetId || undefined,
            host: notification.host || undefined,
            text,
          };
        },
      };
    }
    return {
      endpoint: '/api/pet/chat',
      placeholder: '快速回复旺财...',
      buildPayload(text) {
        return { text };
      },
    };
  }

  function createNotificationQueue({ maxVisible = MAX_VISIBLE_CARDS, maxOverflow = MAX_OVERFLOW_CARDS } = {}) {
    const visible = [];
    const overflow = [];

    function promoteFromOverflow(now) {
      while (visible.length < maxVisible && overflow.length > 0) {
        const next = overflow.shift();
        next.lastTickAt = now;
        visible.push(next);
      }
    }

    function updatePauseFlag(card, now) {
      const nextPaused = Boolean(card.hoverPaused || card.focusPaused);
      if (card.paused === nextPaused) return;
      if (nextPaused) {
        card.remainingMs = Math.max(0, card.remainingMs - Math.max(0, now - card.lastTickAt));
      } else {
        card.lastTickAt = now;
      }
      card.paused = nextPaused;
    }

    return {
      push(raw, now = Date.now()) {
        const incoming = normalizeNotification(raw, now);

        // Deduplicate / update in-place if same id exists
        const visIdx = visible.findIndex((c) => c.id === incoming.id);
        if (visIdx >= 0) {
          visible[visIdx] = { ...visible[visIdx], ...incoming, lastTickAt: now };
          return { item: visible[visIdx], visible: [...visible], overflowCount: overflow.length };
        }
        const ovIdx = overflow.findIndex((c) => c.id === incoming.id);
        if (ovIdx >= 0) {
          overflow.splice(ovIdx, 1);
        }

        // Insert newest at bottom/front of visible stack; displace oldest unpaused if > maxVisible
        visible.push(incoming);
        if (visible.length > maxVisible) {
          let evictIdx = visible.findIndex((c) => !c.paused);
          if (evictIdx < 0) evictIdx = 0;
          const [displaced] = visible.splice(evictIdx, 1);
          overflow.unshift(displaced);
          if (overflow.length > maxOverflow) {
            overflow.length = maxOverflow;
          }
        }
        return { item: incoming, visible: [...visible], overflowCount: overflow.length };
      },

      dismiss(id, now = Date.now()) {
        let removed = false;
        const visIdx = visible.findIndex((c) => c.id === id);
        if (visIdx >= 0) {
          visible.splice(visIdx, 1);
          removed = true;
          promoteFromOverflow(now);
        } else {
          const ovIdx = overflow.findIndex((c) => c.id === id);
          if (ovIdx >= 0) {
            overflow.splice(ovIdx, 1);
            removed = true;
          }
        }
        return {
          removed,
          visible: [...visible],
          overflowCount: overflow.length,
          remaining: visible.length + overflow.length,
        };
      },

      setHover(id, hovering, now = Date.now()) {
        const card = visible.find((c) => c.id === id);
        if (!card) return false;
        card.hoverPaused = Boolean(hovering);
        updatePauseFlag(card, now);
        return card.paused;
      },

      setFocus(id, focused, now = Date.now()) {
        const card = visible.find((c) => c.id === id);
        if (!card) return false;
        card.focusPaused = Boolean(focused);
        updatePauseFlag(card, now);
        return card.paused;
      },

      tick(now = Date.now()) {
        const expiredIds = [];
        for (let i = visible.length - 1; i >= 0; i--) {
          const card = visible[i];
          if (card.paused) {
            card.lastTickAt = now;
            continue;
          }
          const delta = Math.max(0, now - card.lastTickAt);
          card.lastTickAt = now;
          card.remainingMs = Math.max(0, card.remainingMs - delta);
          if (card.remainingMs <= 0) {
            expiredIds.push(card.id);
            visible.splice(i, 1);
          }
        }
        if (expiredIds.length > 0) {
          promoteFromOverflow(now);
        }
        return {
          expiredIds,
          visible: [...visible],
          overflowCount: overflow.length,
          remaining: visible.length + overflow.length,
        };
      },

      clear() {
        visible.length = 0;
        overflow.length = 0;
      },

      snapshot() {
        return {
          visible: [...visible],
          overflowCount: overflow.length,
          total: visible.length + overflow.length,
        };
      },

      allIds() {
        const ids = new Set();
        for (const c of visible) ids.add(c.id);
        for (const c of overflow) ids.add(c.id);
        return ids;
      },
    };
  }

  const petNotifyCore = Object.freeze({
    MAX_VISIBLE_CARDS,
    classifyHostBadge,
    normalizeSeverity,
    computeNotificationId,
    selectNewestNotifications,
    normalizeNotification,
    resolveReplyTarget,
    createNotificationQueue,
  });

  if (typeof globalThis !== 'undefined') {
    globalThis.__petNotifyCore = petNotifyCore;
  }

  // =========================================================================
  // 2. Runtime Bottom-Right Notification Overlay Controller
  // =========================================================================

  function bootNotifyOverlay() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const stackEl = document.getElementById('notify-stack');
    if (!stackEl) return;

    const params = new URLSearchParams(window.location.search || '');
    const token = params.get('token') || window.__PET_BRIDGE_TOKEN__ || '';
    const isPreview = params.get('preview') === '1' || params.get('preview') === 'true';

    if (isPreview) {
      document.body.classList.add('preview-mode');
    }

    const savedTheme = (() => {
      try { return window.localStorage?.getItem('agy-pet-theme') || ''; } catch { return ''; }
    })();
    if (savedTheme === 'light' || savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }

    const avatarTpl = document.getElementById('notify-avatar-tpl');
    const previewBar = document.getElementById('notify-preview-bar');
    const toastEl = document.getElementById('notify-toast');

    const queue = createNotificationQueue({ maxVisible: MAX_VISIBLE_CARDS });
    const cardEls = new Map();
    const dismissedIds = new Set();
    let overflowPillEl = null;
    let tickTimer = 0;
    let toastTimer = 0;

    function markDismissed(id) {
      if (!id) return;
      dismissedIds.add(String(id));
      if (dismissedIds.size > 200) {
        const first = dismissedIds.values().next().value;
        if (first !== undefined) dismissedIds.delete(first);
      }
    }

    function authHeaders(extra = {}) {
      const headers = { ...extra };
      if (token) headers.Authorization = `Bearer ${token}`;
      return headers;
    }

    async function apiFetch(path, options = {}) {
      const headers = authHeaders(options.headers || {});
      if (options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      return fetch(path, { ...options, headers });
    }

    function hasTauriHost() {
      return Boolean(window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke);
    }

    function invokeTauri(cmd, payload) {
      try {
        const fn = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
        if (fn) {
          const p = fn(cmd, payload);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {}
    }

    function showToast(msg) {
      if (!toastEl || !msg) return;
      toastEl.textContent = String(msg);
      toastEl.classList.add('is-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
    }

    async function openChatDialog(cascadeId) {
      let handled = false;
      try {
        const res = await apiFetch('/api/shell/command', {
          method: 'POST',
          body: JSON.stringify({ action: 'open_chat', cascadeId: cascadeId || undefined }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (hasTauriHost() || data.handled === true || data.shellConnected === true) {
            handled = true;
          }
        }
      } catch {}
      if (!handled && !hasTauriHost()) {
        const url = token ? `/chat?token=${encodeURIComponent(token)}` : '/chat';
        window.open(url, 'agy-pet-chat', 'width=440,height=660');
      }
    }

    async function dismissCard(id, { notifyShell = true } = {}) {
      markDismissed(id);
      const el = cardEls.get(id);
      if (el) {
        el.classList.add('is-leaving');
      }
      const res = queue.dismiss(id, Date.now());
      syncDomCards();
      if (notifyShell) {
        void apiFetch('/api/shell/command', {
          method: 'POST',
          body: JSON.stringify({ action: 'dismiss_notify', id, remaining: res.remaining }),
        }).catch(() => {});
      }
    }

    function buildCardElement(card) {
      const el = document.createElement('article');
      el.className = 'notify-card';
      el.dataset.id = card.id;
      el.dataset.severity = card.severity;

      // Header row: avatar + host badge + title + body + close X
      const head = document.createElement('div');
      head.className = 'notify-head';

      const avatar = document.createElement('div');
      avatar.className = 'notify-avatar';
      avatar.style.color = card.color;
      avatar.setAttribute('aria-hidden', 'true');
      if (avatarTpl && avatarTpl.content) {
        avatar.appendChild(avatarTpl.content.cloneNode(true));
      }

      const main = document.createElement('div');
      main.className = 'notify-head-main';

      const metaRow = document.createElement('div');
      metaRow.className = 'notify-meta-row';

      const hostBadge = document.createElement('span');
      hostBadge.className = `pet-pill ${card.hostBadge.className}`;
      hostBadge.textContent = card.hostBadge.display;
      metaRow.appendChild(hostBadge);

      if (card.severity === 'waiting' || card.severity === 'alert') {
        const sevPill = document.createElement('span');
        sevPill.className = `pet-pill pet-status-${card.severity}`;
        sevPill.textContent = card.severity === 'alert' ? '需要处理' : '等待回复';
        metaRow.appendChild(sevPill);
      }

      const titleEl = document.createElement('h2');
      titleEl.className = 'notify-title';
      titleEl.textContent = card.title;

      main.append(metaRow, titleEl);

      if (card.body) {
        const bodyEl = document.createElement('p');
        bodyEl.className = 'notify-body';
        bodyEl.textContent = card.body;
        main.appendChild(bodyEl);
      }

      const closeX = document.createElement('button');
      closeX.type = 'button';
      closeX.className = 'notify-close-x';
      closeX.setAttribute('aria-label', '关闭通知');
      closeX.textContent = '\u2715';
      closeX.addEventListener('click', () => void dismissCard(card.id));

      head.append(avatar, main, closeX);
      el.appendChild(head);

      // Inline Quick-Reply Row
      const replyTarget = resolveReplyTarget(card);
      const replyForm = document.createElement('form');
      replyForm.className = 'notify-reply-row';

      const replyInput = document.createElement('input');
      replyInput.type = 'text';
      replyInput.className = 'notify-reply-input';
      replyInput.placeholder = replyTarget.placeholder;
      replyInput.setAttribute('aria-label', replyTarget.placeholder);

      const replyBtn = document.createElement('button');
      replyBtn.type = 'submit';
      replyBtn.className = 'pet-btn pet-btn-primary';
      replyBtn.textContent = '回复';

      replyForm.append(replyInput, replyBtn);
      replyForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const text = replyInput.value.trim();
        if (!text) return;
        replyBtn.disabled = true;
        try {
          const res = await apiFetch(replyTarget.endpoint, {
            method: 'POST',
            body: JSON.stringify(replyTarget.buildPayload(text)),
          });
          if (res.ok) {
            showToast('已发送快速回复');
            void dismissCard(card.id);
          } else {
            replyBtn.disabled = false;
            showToast(`回复失败 (${res.status})`);
          }
        } catch {
          replyBtn.disabled = false;
          showToast('发送失败：无法连接 Bridge');
        }
      });
      el.appendChild(replyForm);

      // Bottom Action Buttons
      const actions = document.createElement('div');
      actions.className = 'notify-actions';

      const leftBtns = document.createElement('div');
      leftBtns.className = 'notify-actions-left';

      const btnOpenChat = document.createElement('button');
      btnOpenChat.type = 'button';
      btnOpenChat.className = 'pet-btn';
      btnOpenChat.textContent = '打开对话框';
      btnOpenChat.addEventListener('click', () => {
        void openChatDialog(card.cascadeId);
      });

      const btnJump = document.createElement('button');
      btnJump.type = 'button';
      btnJump.className = 'pet-btn';
      btnJump.textContent = '跳转窗口';
      btnJump.addEventListener('click', async () => {
        try {
          const res = await apiFetch('/api/windows/focus', {
            method: 'POST',
            body: JSON.stringify({
              host: card.host || undefined,
              targetId: card.targetId || undefined,
              cascadeId: card.cascadeId || undefined,
            }),
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => null);
            showToast(errData?.error || '目标窗口未连接');
            return;
          }
          invokeTauri('activate_antigravity_app');
          void dismissCard(card.id);
        } catch {
          showToast('跳转窗口失败');
        }
      });

      leftBtns.append(btnOpenChat, btnJump);

      const btnClose = document.createElement('button');
      btnClose.type = 'button';
      btnClose.className = 'pet-btn pet-btn-ghost';
      btnClose.textContent = '关闭';
      btnClose.addEventListener('click', () => void dismissCard(card.id));

      actions.append(leftBtns, btnClose);
      el.appendChild(actions);

      // Auto-dismiss progress hairline bar
      const timerBar = document.createElement('div');
      timerBar.className = 'notify-timer-bar';
      const timerFill = document.createElement('div');
      timerFill.className = 'notify-timer-fill';
      timerBar.appendChild(timerFill);
      el.appendChild(timerBar);

      // Pause auto-dismiss on hover or while typing in quick-reply input
      el.addEventListener('mouseenter', () => queue.setHover(card.id, true, Date.now()));
      el.addEventListener('mouseleave', () => queue.setHover(card.id, false, Date.now()));
      el.addEventListener('focusin', () => queue.setFocus(card.id, true, Date.now()));
      el.addEventListener('focusout', (ev) => {
        if (!el.contains(ev.relatedTarget)) {
          queue.setFocus(card.id, false, Date.now());
        }
      });

      el._timerFill = timerFill;
      el._titleEl = titleEl;
      el._bodyEl = main.querySelector('.notify-body');
      return el;
    }

    function syncDomCards() {
      const snap = queue.snapshot();
      const visibleIds = new Set(snap.visible.map((c) => c.id));

      // Remove dismissed cards
      for (const [id, el] of cardEls.entries()) {
        if (!visibleIds.has(id)) {
          el.remove();
          cardEls.delete(id);
        }
      }

      // Overflow count pill (if > 3 notifications)
      if (snap.overflowCount > 0) {
        if (!overflowPillEl) {
          overflowPillEl = document.createElement('div');
          overflowPillEl.className = 'notify-overflow-pill';
        }
        overflowPillEl.textContent = `另有 ${snap.overflowCount} 条待看通知`;
        if (overflowPillEl.parentNode !== stackEl) {
          stackEl.prepend(overflowPillEl);
        }
      } else if (overflowPillEl) {
        overflowPillEl.remove();
      }

      // Ensure visible cards exist in order and update text + progress bars
      for (const card of snap.visible) {
        let el = cardEls.get(card.id);
        if (!el) {
          el = buildCardElement(card);
          cardEls.set(card.id, el);
          stackEl.appendChild(el);
        } else {
          el.dataset.severity = card.severity;
          if (el._titleEl) el._titleEl.textContent = card.title;
          if (el._bodyEl) el._bodyEl.textContent = card.body;
        }
        const pct = Math.max(0, Math.min(100, (card.remainingMs / Math.max(1, card.durationMs)) * 100));
        if (el._timerFill) {
          el._timerFill.style.width = `${pct.toFixed(1)}%`;
        }
      }

      syncTimerLoop();
    }

    function syncTimerLoop() {
      const snap = queue.snapshot();
      if (snap.visible.length === 0) {
        if (tickTimer) {
          clearInterval(tickTimer);
          tickTimer = 0;
        }
        return;
      }
      if (!tickTimer) {
        tickTimer = setInterval(() => {
          const res = queue.tick(Date.now());
          for (const expiredId of res.expiredIds) {
            markDismissed(expiredId);
          }
          syncDomCards();
          if (res.expiredIds.length > 0 && res.remaining === 0) {
            void apiFetch('/api/shell/command', {
              method: 'POST',
              body: JSON.stringify({ action: 'dismiss_notify', remaining: 0 }),
            }).catch(() => {});
          }
        }, 120);
      }
    }

    function pushNotification(raw) {
      if (!raw || typeof raw !== 'object') return;
      queue.push(raw, Date.now());
      syncDomCards();
    }

    // Hit-test helper for desktop shell click-through
    window.__notifyHitTest = (clientX, clientY) => {
      const x = Number(clientX);
      const y = Number(clientY);
      for (const el of cardEls.values()) {
        const r = el.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
      }
      if (isPreview && previewBar) {
        const r = previewBar.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
      }
      return false;
    };

    // SSE Stream
    let es = null;
    let reconnectTimer = 0;
    let reconnectDelay = 1200;

    function ingestStateNotifications(list) {
      const activeIds = queue.allIds();
      const selected = selectNewestNotifications(list, {
        maxCount: MAX_VISIBLE_CARDS,
        dismissedIds,
        activeIds,
      });
      for (const item of selected) {
        pushNotification(item);
      }
    }

    function handleSseEvent(eventType, rawData) {
      let data = rawData;
      if (typeof rawData === 'string') {
        try { data = JSON.parse(rawData); } catch { return; }
      }
      if (!data || typeof data !== 'object') return;
      const type = eventType === 'message' && data.type ? data.type : eventType;

      if (type === 'notify') {
        const ntf = data.notification || data;
        if (ntf?.id) dismissedIds.delete(String(ntf.id));
        pushNotification(ntf);
      } else if (type === 'state' && Array.isArray(data.notifications)) {
        ingestStateNotifications(data.notifications);
      } else if (type === 'command') {
        if (data.action === 'dismiss_notify' && data.id) {
          void dismissCard(data.id, { notifyShell: false });
        } else if (data.action === 'clear_notify') {
          for (const id of queue.allIds()) markDismissed(id);
          queue.clear();
          syncDomCards();
        }
      }
    }

    function connectEvents() {
      if (typeof EventSource === 'undefined') return;
      if (es) {
        try { es.close(); } catch {}
        es = null;
      }
      try {
        es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
      } catch {
        return;
      }
      es.onopen = () => { reconnectDelay = 1200; };
      for (const name of ['notify', 'state', 'command']) {
        es.addEventListener(name, (ev) => handleSseEvent(name, ev.data));
      }
      es.onmessage = (ev) => handleSseEvent('message', ev.data);
      es.onerror = () => {
        if (es) {
          try { es.close(); } catch {}
          es = null;
        }
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectEvents, reconnectDelay);
        reconnectDelay = Math.min(12000, Math.round(reconnectDelay * 1.6));
      };
    }

    async function loadInitial() {
      try {
        const res = await apiFetch('/api/state');
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.notifications)) {
          ingestStateNotifications(data.notifications);
        }
      } catch {}
    }

    // Preview toolbar demos
    previewBar?.addEventListener('click', (ev) => {
      const demoBtn = ev.target.closest('[data-demo-notify]');
      if (demoBtn) {
        const kind = demoBtn.getAttribute('data-demo-notify');
        const samples = {
          local: {
            title: '本地单测已全部通过',
            body: 'packages/pet-bot 18 个测试全部绿色，随时可以合并。',
            hostType: 'local',
            windowTitle: 'agy-max',
            severity: 'happy',
            cascadeId: 'demo-local-1',
          },
          ssh: {
            title: '远程构建等待确认',
            body: 'prod-gpu-01 上的 Docker 镜像需要确认是否推送到仓库。',
            host: 'prod-gpu-01',
            hostType: 'ssh',
            severity: 'waiting',
            cascadeId: 'demo-ssh-2',
          },
          wsl: {
            title: 'WSL 编译出现告警',
            body: 'Ubuntu-24.04 中的 cargo check 报告 1 处未使用的变量。',
            host: 'Ubuntu-24.04',
            hostType: 'wsl',
            severity: 'alert',
            cascadeId: 'demo-wsl-3',
          },
          colab: {
            title: 'Colab 训练第 10 轮完成',
            body: 'T4 Runtime loss 降至 0.084，验证集准确率 97.4%。',
            host: 'colab-t4',
            hostType: 'colab',
            severity: 'info',
          },
        };
        pushNotification(samples[kind] || samples.local);
        return;
      }
      if (ev.target.closest('#notify-preview-theme')) {
        const cur = document.documentElement.getAttribute('data-theme');
        const next = cur === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { window.localStorage?.setItem('agy-pet-theme', next); } catch {}
      }
    });

    window.addEventListener('pagehide', () => {
      clearInterval(tickTimer);
      clearTimeout(reconnectTimer);
      if (es) {
        try { es.close(); } catch {}
      }
    });

    void loadInitial();
    connectEvents();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootNotifyOverlay, { once: true });
    } else {
      bootNotifyOverlay();
    }
  }
})();
