(() => {
  'use strict';

  // =========================================================================
  // 1. Pure Helpers (Safe Markdown, XSS Neutralization, Normalization)
  // =========================================================================

  const MOOD_LABELS = Object.freeze({
    idle: '休息中',
    working: '工作中',
    thinking: '思考中',
    waiting: '等待回复',
    alert: '需要注意',
    happy: '开心',
  });

  const STATUS_LABELS = Object.freeze({
    running: '运行中',
    waiting: '等待中',
    unread: '未读',
    idle: '空闲',
    alert: '异常',
  });

  const SAFE_LINK_PROTOCOL = /^https?:/i;

  function escapeHtml(raw) {
    return String(raw == null ? '' : raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderInlineMarkdown(escapedLine) {
    const codeSpans = [];
    let out = escapedLine.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    // Safe markdown links: [label](url) — strictly allow http/https only, drop unsafe schemes and placeholder NULs
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, rawUrl) => {
      const url = rawUrl.trim();
      const decodedForCheck = url.replace(/&amp;/g, '&');
      if (!SAFE_LINK_PROTOCOL.test(decodedForCheck) || /[\s\u0000]/.test(url)) {
        return label;
      }
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(
      /(^|[\s([（【「“])\*([^*\s](?:[^*\n]*?[^*\s])?)\*(?=[\s)\]}）】」”，。！？、.,!?:;]|$)/g,
      '$1<em>$2</em>'
    );

    out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)] || '');
    return out;
  }

  function renderSafeMarkdown(rawText) {
    const text = String(rawText == null ? '' : rawText).replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return '<p></p>';

    // Step 1: Escape ALL HTML first so raw tags can never become DOM nodes.
    const escaped = escapeHtml(text);

    // Step 2: Extract fenced code blocks before block parsing.
    const codeBlocks = [];
    const withPlaceholders = escaped.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, _lang, body) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${body.replace(/\n$/, '')}</code></pre>`);
      return `\n\u0000BLOCK${idx}\u0000\n`;
    });

    const lines = withPlaceholders.split('\n');
    const htmlParts = [];
    let listType = null;
    let paragraph = [];

    const flushParagraph = () => {
      if (paragraph.length === 0) return;
      htmlParts.push(`<p>${paragraph.map(renderInlineMarkdown).join('<br>')}</p>`);
      paragraph = [];
    };

    const closeList = () => {
      if (!listType) return;
      htmlParts.push(listType === 'ul' ? '</ul>' : '</ol>');
      listType = null;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      const blockMatch = trimmed.match(/^\u0000BLOCK(\d+)\u0000$/);
      if (blockMatch) {
        flushParagraph();
        closeList();
        htmlParts.push(codeBlocks[Number(blockMatch[1])] || '');
        continue;
      }

      if (!trimmed) {
        flushParagraph();
        closeList();
        continue;
      }

      const ulMatch = line.match(/^\s*[-*]\s+(.+)$/);
      if (ulMatch) {
        flushParagraph();
        if (listType !== 'ul') {
          closeList();
          htmlParts.push('<ul>');
          listType = 'ul';
        }
        htmlParts.push(`<li>${renderInlineMarkdown(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
      if (olMatch) {
        flushParagraph();
        if (listType !== 'ol') {
          closeList();
          htmlParts.push('<ol>');
          listType = 'ol';
        }
        htmlParts.push(`<li>${renderInlineMarkdown(olMatch[1])}</li>`);
        continue;
      }

      const quoteMatch = line.match(/^\s*&gt;\s?(.*)$/);
      if (quoteMatch) {
        flushParagraph();
        closeList();
        htmlParts.push(`<blockquote>${renderInlineMarkdown(quoteMatch[1])}</blockquote>`);
        continue;
      }

      closeList();
      paragraph.push(line);
    }

    flushParagraph();
    closeList();
    return htmlParts.join('');
  }

  function formatMoodBadge(mood) {
    const key = String(mood || 'idle').trim().toLowerCase();
    const normalized = MOOD_LABELS[key] ? key : 'idle';
    return {
      mood: normalized,
      label: MOOD_LABELS[normalized],
      className: `pet-mood-${normalized}`,
    };
  }

  function classifyHostKind(item) {
    const raw = String(item?.hostType || item?.kind || item?.runtime || item?.type || item?.host || '').toLowerCase();
    if (raw.includes('colab')) return { kind: 'colab', label: 'Colab', className: 'pet-host-colab' };
    if (raw.includes('wsl')) return { kind: 'wsl', label: 'WSL', className: 'pet-host-wsl' };
    if (raw.includes('ssh') || (item?.host && !/^(local|localhost|127\.0\.0\.1)$/i.test(String(item.host)))) {
      return { kind: 'ssh', label: 'SSH', className: 'pet-host-ssh' };
    }
    return { kind: 'local', label: '本机', className: 'pet-host-local' };
  }

  function normalizeWindowStatus(rawStatus) {
    const s = String(rawStatus || 'idle').trim().toLowerCase();
    if (s === 'active' || s === 'working' || s === 'running' || s === 'busy') return 'running';
    if (s === 'waiting' || s === 'attention' || s === 'need_input') return 'waiting';
    if (s === 'unread' || s === 'done' || s === 'new') return 'unread';
    if (s === 'alert' || s === 'error' || s === 'failed') return 'alert';
    return 'idle';
  }

  function normalizeWindowsPayload(payload) {
    const list = Array.isArray(payload)
      ? payload
      : (Array.isArray(payload?.windows) ? payload.windows : (Array.isArray(payload?.hosts) ? payload.hosts : []));

    return list.map((win, idx) => {
      const hostInfo = classifyHostKind(win);
      const conversationsRaw = Array.isArray(win?.conversations)
        ? win.conversations
        : (Array.isArray(win?.sessions) ? win.sessions : []);

      const conversations = conversationsRaw.map((c, cIdx) => ({
        cascadeId: String(c?.cascadeId || c?.id || `conv-${idx}-${cIdx}`),
        title: String(c?.title || c?.name || c?.project || '未命名对话'),
        status: normalizeWindowStatus(c?.status || c?.attentionState || c?.state),
        project: String(c?.project || c?.projectName || win?.project || ''),
      }));

      // Derive aggregate window status if not directly provided
      let status = normalizeWindowStatus(win?.status || win?.attentionState || win?.state);
      if (status === 'idle' && conversations.length > 0) {
        if (conversations.some((c) => c.status === 'alert')) status = 'alert';
        else if (conversations.some((c) => c.status === 'waiting')) status = 'waiting';
        else if (conversations.some((c) => c.status === 'running')) status = 'running';
        else if (conversations.some((c) => c.status === 'unread')) status = 'unread';
      }

      return {
        id: String(win?.id || win?.targetId || win?.host || `win-${idx}`),
        targetId: win?.targetId || win?.id || '',
        host: String(win?.host || win?.hostName || ''),
        hostLabel: hostInfo.label,
        hostClass: hostInfo.className,
        hostKind: hostInfo.kind,
        title: String(win?.title || win?.label || win?.name || win?.project || win?.host || '本地窗口'),
        subtitle: String(win?.folderPath || win?.workspace || win?.host || ''),
        status,
        statusLabel: STATUS_LABELS[status] || STATUS_LABELS.idle,
        cascadeId: String(win?.activeCascadeId || win?.cascadeId || conversations[0]?.cascadeId || ''),
        connected: win?.open !== false && win?.connected !== false,
        conversations,
      };
    });
  }

  function buildAuthHeaders(token, extra = {}) {
    const headers = { ...extra };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  function buildEventsUrl(token) {
    return `/api/events?token=${encodeURIComponent(String(token || ''))}`;
  }

  function formatTimeShort(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  const petChatCore = Object.freeze({
    escapeHtml,
    renderSafeMarkdown,
    formatMoodBadge,
    classifyHostKind,
    normalizeWindowStatus,
    normalizeWindowsPayload,
    buildAuthHeaders,
    buildEventsUrl,
    formatTimeShort,
  });

  if (typeof globalThis !== 'undefined') {
    globalThis.__petChatCore = petChatCore;
  }

  // =========================================================================
  // 2. Runtime Chat App Controller
  // =========================================================================

  function bootChatApp() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const messagesEl = document.getElementById('chat-messages');
    if (!messagesEl) return;

    const params = new URLSearchParams(window.location.search || '');
    const token = params.get('token') || window.__PET_BRIDGE_TOKEN__ || '';

    // Restore theme
    const savedTheme = (() => {
      try { return window.localStorage?.getItem('agy-pet-theme') || ''; } catch { return ''; }
    })();
    if (savedTheme === 'light' || savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }

    const avatarEl = document.getElementById('chat-mini-avatar');
    const botNameEl = document.getElementById('chat-bot-name');
    const connDotEl = document.getElementById('chat-conn-dot');
    const moodBadgeEl = document.getElementById('chat-mood-badge');
    const moodTextEl = document.getElementById('chat-mood-text');
    const emptyStateEl = document.getElementById('chat-empty-state');
    const typingEl = document.getElementById('chat-typing');
    const typingLabelEl = document.getElementById('chat-typing-label');
    const windowCountEl = document.getElementById('chat-window-count');
    const chatForm = document.getElementById('chat-form');
    const chatInput = document.getElementById('chat-input');
    const sendBtn = document.getElementById('chat-send-btn');
    const chipsEl = document.getElementById('chat-chips');
    const toastEl = document.getElementById('chat-toast');

    const btnTogglePet = document.getElementById('btn-toggle-pet');
    const btnToggleNotify = document.getElementById('btn-toggle-notify');
    const btnDrawerWindows = document.getElementById('btn-drawer-windows');
    const btnDrawerMemory = document.getElementById('btn-drawer-memory');
    const btnToggleTheme = document.getElementById('btn-toggle-theme');

    const drawerWindows = document.getElementById('drawer-windows');
    const drawerMemory = document.getElementById('drawer-memory');
    const windowsListEl = document.getElementById('windows-list');
    const btnRefreshWindows = document.getElementById('btn-refresh-windows');
    const btnOpenNewProject = document.getElementById('btn-open-new-project');

    const btnRefreshMemory = document.getElementById('btn-refresh-memory');
    const memoryContentEl = document.getElementById('memory-content');
    const memoryForm = document.getElementById('memory-form');
    const memorySectionEl = document.getElementById('memory-section');
    const memoryInputEl = document.getElementById('memory-input');
    const laterForm = document.getElementById('later-form');
    const laterTextEl = document.getElementById('later-text');
    const laterDueEl = document.getElementById('later-due');
    const laterListEl = document.getElementById('later-list');
    const personaBotEl = document.getElementById('persona-bot');
    const personaStyleEl = document.getElementById('persona-style');

    const modalEl = document.getElementById('new-project-modal');
    const modalForm = document.getElementById('new-project-form');
    const projNameEl = document.getElementById('proj-name');
    const projPathEl = document.getElementById('proj-path');
    const projHostEl = document.getElementById('proj-host');
    const projConvTitleEl = document.getElementById('proj-conv-title');
    const projPromptEl = document.getElementById('proj-prompt');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const btnCancelModal = document.getElementById('btn-cancel-modal');

    // Local App State
    let botName = '星灵小助';
    let petVisible = true;
    let notifyPaused = false;
    let petBusy = false;
    let activeDrawer = '';
    let messages = [];
    let windowsData = [];
    let memoryMarkdown = '';
    let laterItems = [];
    let personaBot = '';
    let personaStyle = '';
    let toastTimer = 0;

    async function apiFetch(path, options = {}) {
      const headers = buildAuthHeaders(token, options.headers || {});
      if (options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      return fetch(path, { ...options, headers });
    }

    function showToast(msg) {
      if (!toastEl || !msg) return;
      toastEl.textContent = String(msg);
      toastEl.classList.add('is-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2500);
    }

    function invokeTauriActivate() {
      try {
        const fn = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
        if (fn) {
          const p = fn('activate_antigravity_app');
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {}
    }

    function setConnectionStatus(online) {
      if (!connDotEl) return;
      connDotEl.classList.toggle('is-online', Boolean(online));
      connDotEl.classList.toggle('is-offline', !online);
      connDotEl.title = online ? '已连接到 Bridge Sidecar' : '连接断开，正在重连...';
    }

    function updateMoodUI(mood) {
      const info = formatMoodBadge(mood);
      if (avatarEl) avatarEl.setAttribute('data-mood', info.mood);
      if (moodBadgeEl) {
        moodBadgeEl.className = `pet-pill ${info.className}`;
      }
      if (moodTextEl) moodTextEl.textContent = info.label;
    }

    function updateBusyUI(busy) {
      petBusy = Boolean(busy);
      if (typingEl) typingEl.classList.toggle('is-visible', petBusy);
      if (typingLabelEl) typingLabelEl.textContent = `${botName}正在回复...`;
    }

    function updateToggleButtons() {
      if (btnTogglePet) {
        btnTogglePet.classList.toggle('pet-btn-active', petVisible);
        btnTogglePet.textContent = petVisible ? '隐藏 3D 宠物' : '显示 3D 宠物';
      }
      if (btnToggleNotify) {
        btnToggleNotify.classList.toggle('pet-btn-active', !notifyPaused);
        btnToggleNotify.textContent = notifyPaused ? '通知已静音' : '通知开启';
      }
      if (btnDrawerWindows) {
        btnDrawerWindows.classList.toggle('pet-btn-active', activeDrawer === 'windows');
      }
      if (btnDrawerMemory) {
        btnDrawerMemory.classList.toggle('pet-btn-active', activeDrawer === 'memory');
      }
    }

    function setDrawer(name) {
      activeDrawer = activeDrawer === name ? '' : name;
      drawerWindows?.classList.toggle('is-open', activeDrawer === 'windows');
      drawerWindows?.setAttribute('aria-hidden', activeDrawer === 'windows' ? 'false' : 'true');
      drawerMemory?.classList.toggle('is-open', activeDrawer === 'memory');
      drawerMemory?.setAttribute('aria-hidden', activeDrawer === 'memory' ? 'false' : 'true');
      updateToggleButtons();
      if (activeDrawer === 'windows') void refreshWindows();
      if (activeDrawer === 'memory') void refreshMemoryAndLater();
    }

    function createMiniAvatarNode() {
      const wrap = document.createElement('div');
      wrap.className = 'chat-msg-avatar';
      wrap.setAttribute('aria-hidden', 'true');
      const headerSvg = avatarEl?.querySelector('svg');
      if (headerSvg) {
        wrap.appendChild(headerSvg.cloneNode(true));
      }
      return wrap;
    }

    function renderMessages() {
      const stickToBottom = (messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight) < 80;
      messagesEl.textContent = '';

      if (!messages.length) {
        if (emptyStateEl) messagesEl.appendChild(emptyStateEl);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const msg of messages) {
        const role = msg.role === 'user' ? 'user' : (msg.role === 'system' ? 'system' : 'bot');
        const row = document.createElement('div');
        row.className = `chat-msg chat-msg-${role}`;

        if (role === 'bot') {
          row.appendChild(createMiniAvatarNode());
        }

        const col = document.createElement('div');
        col.className = 'chat-msg-col';

        const bubble = document.createElement('div');
        bubble.className = 'chat-bubble md-body';
        // Safe Markdown: renderSafeMarkdown strictly escapes ALL HTML first.
        bubble.innerHTML = renderSafeMarkdown(msg.text || '');
        col.appendChild(bubble);

        const timeStr = formatTimeShort(msg.ts);
        if (timeStr || msg.pending) {
          const meta = document.createElement('div');
          meta.className = 'chat-msg-meta';
          meta.textContent = msg.pending ? '发送中...' : timeStr;
          col.appendChild(meta);
        }

        row.appendChild(col);
        frag.appendChild(row);
      }

      messagesEl.appendChild(frag);
      if (stickToBottom) {
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }
    }

    function mergeChatMessage(msg) {
      if (!msg || typeof msg !== 'object') return;
      const text = String(msg.text || msg.content || '').trim();
      if (!text) return;
      const role = msg.role === 'user' ? 'user' : (msg.role === 'system' ? 'system' : 'bot');
      const normalized = {
        id: String(msg.id || `${role}-${msg.ts || Date.now()}-${text.slice(0, 24)}`),
        role,
        text,
        ts: msg.ts || Date.now(),
        pending: Boolean(msg.pending),
      };

      const existingIdx = messages.findIndex((m) => m.id === normalized.id);
      if (existingIdx >= 0) {
        messages[existingIdx] = normalized;
      } else {
        // Reconcile optimistic pending user bubble with confirmed server echo
        const pendingIdx = role === 'user'
          ? messages.findIndex((m) => m.pending && m.role === 'user' && m.text === normalized.text)
          : -1;
        if (pendingIdx >= 0) {
          messages[pendingIdx] = normalized;
        } else {
          messages.push(normalized);
          if (messages.length > 120) messages = messages.slice(-120);
        }
      }
      if (role === 'bot') {
        updateBusyUI(false);
      }
      renderMessages();
    }

    function setChatHistory(list) {
      if (!Array.isArray(list)) return;
      messages = [];
      for (const item of list) {
        const text = String(item?.text || item?.content || '').trim();
        if (!text) continue;
        messages.push({
          id: String(item.id || `hist-${messages.length}`),
          role: item.role === 'user' ? 'user' : (item.role === 'system' ? 'system' : 'bot'),
          text,
          ts: item.ts || Date.now(),
        });
      }
      renderMessages();
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    // ---- Multi-Window Drawer Rendering ----

    function populateHostSelector() {
      if (!projHostEl) return;
      const currentVal = projHostEl.value;
      projHostEl.textContent = '';
      const localOpt = document.createElement('option');
      localOpt.value = '';
      localOpt.textContent = '本机 (Local)';
      projHostEl.appendChild(localOpt);

      const seen = new Set(['']);
      for (const win of windowsData) {
        if (win.host && !seen.has(win.host)) {
          seen.add(win.host);
          const opt = document.createElement('option');
          opt.value = win.host;
          opt.textContent = `${win.hostLabel} · ${win.host}`;
          projHostEl.appendChild(opt);
        }
      }
      if (seen.has(currentVal)) projHostEl.value = currentVal;
    }

    function renderWindowsDrawer() {
      if (windowCountEl) {
        windowCountEl.textContent = `${windowsData.length} 个窗口`;
      }
      populateHostSelector();
      if (!windowsListEl) return;
      windowsListEl.textContent = '';

      if (windowsData.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'drawer-card';
        const p = document.createElement('div');
        p.className = 'drawer-card-sub';
        p.textContent = '暂无已连接的本机、SSH、WSL 或 Colab 窗口。';
        empty.appendChild(p);
        windowsListEl.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const win of windowsData) {
        const card = document.createElement('div');
        card.className = 'drawer-card';

        const head = document.createElement('div');
        head.className = 'drawer-card-head';

        const titleCol = document.createElement('div');
        titleCol.style.minWidth = '0';

        const badges = document.createElement('div');
        badges.className = 'drawer-badges';

        const hostPill = document.createElement('span');
        hostPill.className = `pet-pill ${win.hostClass}`;
        hostPill.textContent = win.hostLabel;
        badges.appendChild(hostPill);

        const statusPill = document.createElement('span');
        statusPill.className = `pet-pill pet-status-${win.status}`;
        const dot = document.createElement('span');
        dot.className = 'pet-pill-dot';
        const stTxt = document.createElement('span');
        stTxt.textContent = win.statusLabel;
        statusPill.append(dot, stTxt);
        badges.appendChild(statusPill);

        const title = document.createElement('div');
        title.className = 'drawer-card-title';
        title.style.marginTop = '5px';
        title.textContent = win.title;

        titleCol.append(badges, title);
        if (win.subtitle && win.subtitle !== win.title) {
          const sub = document.createElement('div');
          sub.className = 'drawer-card-sub';
          sub.textContent = win.subtitle;
          titleCol.appendChild(sub);
        }

        const focusBtn = document.createElement('button');
        focusBtn.type = 'button';
        focusBtn.className = 'pet-btn';
        focusBtn.textContent = '切到窗口';
        focusBtn.addEventListener('click', () => {
          void focusWindowTarget({ host: win.host, targetId: win.targetId, cascadeId: win.cascadeId });
        });

        head.append(titleCol, focusBtn);
        card.appendChild(head);

        // Per-session controls (send command / stop / focus)
        if (win.conversations.length > 0) {
          const sessWrap = document.createElement('div');
          sessWrap.className = 'drawer-session-list';

          for (const conv of win.conversations.slice(0, 6)) {
            const sess = document.createElement('div');
            sess.className = 'drawer-session';

            const top = document.createElement('div');
            top.className = 'drawer-session-top';

            const sName = document.createElement('span');
            sName.className = 'drawer-session-name';
            sName.textContent = conv.title;
            sName.title = conv.title;

            const sPill = document.createElement('span');
            sPill.className = `pet-pill pet-status-${conv.status}`;
            sPill.textContent = STATUS_LABELS[conv.status] || STATUS_LABELS.idle;
            top.append(sName, sPill);

            const acts = document.createElement('div');
            acts.className = 'drawer-session-actions';

            const btnJump = document.createElement('button');
            btnJump.type = 'button';
            btnJump.className = 'pet-btn';
            btnJump.textContent = '聚焦';
            btnJump.addEventListener('click', () => {
              void focusWindowTarget({ host: win.host, targetId: win.targetId, cascadeId: conv.cascadeId });
            });

            const btnToggleSend = document.createElement('button');
            btnToggleSend.type = 'button';
            btnToggleSend.className = 'pet-btn';
            btnToggleSend.textContent = '发送指令';

            const btnStop = document.createElement('button');
            btnStop.type = 'button';
            btnStop.className = conv.status === 'running' ? 'pet-btn pet-btn-danger' : 'pet-btn';
            btnStop.textContent = '停止';
            btnStop.addEventListener('click', async () => {
              try {
                const res = await apiFetch('/api/conversations/cancel', {
                  method: 'POST',
                  body: JSON.stringify({ cascadeId: conv.cascadeId, targetId: win.targetId, host: win.host }),
                });
                showToast(res.ok ? `已停止会话: ${conv.title}` : '停止请求失败');
                void refreshWindows();
              } catch {
                showToast('无法连接到 Bridge');
              }
            });

            acts.append(btnJump, btnToggleSend, btnStop);

            const inlineForm = document.createElement('form');
            inlineForm.className = 'drawer-inline-send';
            inlineForm.style.display = 'none';

            const inlineInput = document.createElement('input');
            inlineInput.type = 'text';
            inlineInput.className = 'pet-field-input';
            inlineInput.placeholder = '输入要发给该会话的指令...';

            const inlineSubmit = document.createElement('button');
            inlineSubmit.type = 'submit';
            inlineSubmit.className = 'pet-btn pet-btn-primary';
            inlineSubmit.textContent = '发';

            inlineForm.append(inlineInput, inlineSubmit);
            inlineForm.addEventListener('submit', async (ev) => {
              ev.preventDefault();
              const cmdText = inlineInput.value.trim();
              if (!cmdText) return;
              inlineInput.value = '';
              try {
                const res = await apiFetch('/api/conversations/send', {
                  method: 'POST',
                  body: JSON.stringify({
                    cascadeId: conv.cascadeId,
                    targetId: win.targetId,
                    host: win.host,
                    text: cmdText,
                  }),
                });
                showToast(res.ok ? '指令已发送' : '发送失败');
                inlineForm.style.display = 'none';
              } catch {
                showToast('发送失败：无法连接 Bridge');
              }
            });

            btnToggleSend.addEventListener('click', () => {
              const nextOpen = inlineForm.style.display === 'none';
              inlineForm.style.display = nextOpen ? 'flex' : 'none';
              if (nextOpen) inlineInput.focus();
            });

            sess.append(top, acts, inlineForm);
            sessWrap.appendChild(sess);
          }

          card.appendChild(sessWrap);
        }

        frag.appendChild(card);
      }

      windowsListEl.appendChild(frag);
    }

    async function focusWindowTarget(target) {
      try {
        const res = await apiFetch('/api/windows/focus', {
          method: 'POST',
          body: JSON.stringify(target),
        });
        invokeTauriActivate();
        showToast(res.ok ? '已请求切换窗口' : '切换窗口失败');
      } catch {
        showToast('无法连接 Bridge');
      }
    }

    async function refreshWindows() {
      try {
        const res = await apiFetch('/api/windows');
        if (!res.ok) return;
        const data = await res.json();
        windowsData = normalizeWindowsPayload(data);
        renderWindowsDrawer();
      } catch {}
    }

    // ---- Memory & Later Drawer Rendering ----

    function renderMemoryUI() {
      if (memoryContentEl) {
        memoryContentEl.textContent = memoryMarkdown.trim() || 'MEMORY.md 当前为空。';
      }
      if (personaBotEl) {
        personaBotEl.textContent = personaBot.trim() || '暂未加载 BOT.md。';
      }
      if (personaStyleEl) {
        personaStyleEl.textContent = personaStyle.trim() || '暂未加载 STYLE.md。';
      }
    }

    function renderLaterUI() {
      if (!laterListEl) return;
      laterListEl.textContent = '';

      if (!Array.isArray(laterItems) || laterItems.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'drawer-card-sub';
        empty.textContent = '暂无稍后提醒事项。';
        laterListEl.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const item of laterItems) {
        const row = document.createElement('div');
        row.className = `later-item${item.done ? ' is-done' : ''}`;

        const main = document.createElement('div');
        main.style.minWidth = '0';

        const title = document.createElement('div');
        title.style.fontWeight = '600';
        title.style.fontSize = '12.5px';
        title.textContent = String(item.text || item.title || item.raw || '');
        main.appendChild(title);

        if (item.due || item.host) {
          const sub = document.createElement('div');
          sub.className = 'drawer-card-sub';
          sub.textContent = [item.due, item.host].filter(Boolean).join(' · ');
          main.appendChild(sub);
        }

        row.appendChild(main);

        if (!item.done && item.id) {
          const doneBtn = document.createElement('button');
          doneBtn.type = 'button';
          doneBtn.className = 'pet-btn';
          doneBtn.textContent = '完成';
          doneBtn.addEventListener('click', async () => {
            try {
              const res = await apiFetch('/api/pet/later', {
                method: 'POST',
                body: JSON.stringify({ action: 'done', id: item.id }),
              });
              if (res.ok) {
                item.done = true;
                renderLaterUI();
                showToast('提醒已标记完成');
              }
            } catch {
              showToast('操作失败');
            }
          });
          row.appendChild(doneBtn);
        }

        frag.appendChild(row);
      }
      laterListEl.appendChild(frag);
    }

    function applyStateSnapshot(data) {
      if (!data || typeof data !== 'object') return;
      const pet = data.pet || {};

      if (typeof pet.name === 'string' && pet.name.trim()) {
        botName = pet.name.trim();
        if (botNameEl) botNameEl.textContent = botName;
      }
      if (typeof pet.visible === 'boolean') petVisible = pet.visible;
      if (pet.settings && typeof pet.settings === 'object') {
        notifyPaused = pet.settings.petNotifyMode === 'off' || pet.settings.petNotifyMode === 'mute';
      }
      updateToggleButtons();
      updateMoodUI(pet.anim || pet.mood || 'idle');
      updateBusyUI(Boolean(pet.busy));

      if (Array.isArray(data.windows)) {
        windowsData = normalizeWindowsPayload(data.windows);
        renderWindowsDrawer();
      }
      if (Array.isArray(data.chat)) {
        setChatHistory(data.chat);
      }

      const profile = data.profile || pet.profile || {};
      if (typeof data.memory === 'string') memoryMarkdown = data.memory;
      else if (typeof profile.memory === 'string') memoryMarkdown = profile.memory;

      if (typeof profile.bot === 'string') personaBot = profile.bot;
      if (typeof profile.style === 'string') personaStyle = profile.style;

      const nextLater = data.laterItems || data.later || profile.laterItems;
      if (Array.isArray(nextLater)) {
        laterItems = nextLater;
      }
      renderMemoryUI();
      renderLaterUI();
    }

    async function refreshMemoryAndLater() {
      try {
        const res = await apiFetch('/api/state');
        if (res.ok) {
          const data = await res.json();
          applyStateSnapshot(data);
        }
      } catch {}
    }

    // ---- Chat Sending ----

    async function sendUserMessage(rawText) {
      const text = String(rawText || '').trim();
      if (!text) return;

      const tempId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      mergeChatMessage({ id: tempId, role: 'user', text, ts: Date.now(), pending: true });
      updateBusyUI(true);
      updateMoodUI('thinking');

      try {
        const res = await apiFetch('/api/pet/chat', {
          method: 'POST',
          body: JSON.stringify({ text }),
        });
        if (!res.ok) {
          updateBusyUI(false);
          showToast(`发送失败 (${res.status})`);
          return;
        }
        const data = await res.json().catch(() => ({}));
        // Mark optimistic message confirmed
        const idx = messages.findIndex((m) => m.id === tempId);
        if (idx >= 0) {
          messages[idx].pending = false;
          renderMessages();
        }
        if (data.reply) {
          mergeChatMessage({
            id: data.replyId || `bot-${Date.now()}`,
            role: 'bot',
            text: typeof data.reply === 'string' ? data.reply : data.reply.text,
            ts: Date.now(),
          });
        }
      } catch {
        updateBusyUI(false);
        showToast('发送失败：无法连接本地 Bridge');
      }
    }

    function autoSizeTextarea() {
      if (!chatInput) return;
      chatInput.style.height = 'auto';
      chatInput.style.height = `${Math.min(132, Math.max(22, chatInput.scrollHeight))}px`;
    }

    chatInput?.addEventListener('input', autoSizeTextarea);
    chatInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        chatForm?.requestSubmit();
      }
    });

    chatForm?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const text = chatInput?.value || '';
      if (!text.trim()) return;
      chatInput.value = '';
      autoSizeTextarea();
      void sendUserMessage(text);
    });

    chipsEl?.addEventListener('click', (ev) => {
      const chip = ev.target.closest('[data-prompt]');
      if (!chip) return;
      const prompt = chip.getAttribute('data-prompt');
      if (prompt) void sendUserMessage(prompt);
    });

    // ---- Header Quick Actions ----

    btnTogglePet?.addEventListener('click', async () => {
      const next = !petVisible;
      petVisible = next;
      updateToggleButtons();
      try {
        await Promise.allSettled([
          apiFetch('/api/pet/visibility', { method: 'POST', body: JSON.stringify({ visible: next }) }),
          apiFetch('/api/shell/command', { method: 'POST', body: JSON.stringify({ action: next ? 'show_pet' : 'hide_pet' }) }),
        ]);
        showToast(next ? '已显示 3D 宠物' : '已隐藏 3D 宠物');
      } catch {
        showToast('切换失败');
      }
    });

    btnToggleNotify?.addEventListener('click', async () => {
      notifyPaused = !notifyPaused;
      updateToggleButtons();
      try {
        await apiFetch('/api/shell/command', {
          method: 'POST',
          body: JSON.stringify({ action: notifyPaused ? 'pause_notify' : 'resume_notify', paused: notifyPaused }),
        });
        showToast(notifyPaused ? '桌面通知已静音' : '桌面通知已开启');
      } catch {
        showToast('通知开关切换失败');
      }
    });

    btnDrawerWindows?.addEventListener('click', () => setDrawer('windows'));
    btnDrawerMemory?.addEventListener('click', () => setDrawer('memory'));

    btnToggleTheme?.addEventListener('click', () => {
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      const cur = document.documentElement.getAttribute('data-theme') || (prefersDark ? 'dark' : 'light');
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { window.localStorage?.setItem('agy-pet-theme', next); } catch {}
    });

    document.querySelectorAll('[data-close-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => setDrawer(''));
    });

    btnRefreshWindows?.addEventListener('click', () => void refreshWindows());
    btnRefreshMemory?.addEventListener('click', () => void refreshMemoryAndLater());

    // Memory/Later/Persona Drawer Tabs
    document.querySelectorAll('[data-mem-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const target = tabBtn.getAttribute('data-mem-tab');
        document.querySelectorAll('[data-mem-tab]').forEach((b) => {
          const active = b === tabBtn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const panels = {
          memory: document.getElementById('panel-memory'),
          later: document.getElementById('panel-later'),
          persona: document.getElementById('panel-persona'),
        };
        for (const [k, el] of Object.entries(panels)) {
          if (el) el.style.display = k === target ? 'flex' : 'none';
        }
      });
    });

    memoryForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = memoryInputEl?.value.trim() || '';
      const section = memorySectionEl?.value || 'Notes';
      if (!text) return;
      try {
        const res = await apiFetch('/api/pet/memory', {
          method: 'POST',
          body: JSON.stringify({ action: 'append', text, section }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (typeof data.memory === 'string') {
            memoryMarkdown = data.memory;
          } else {
            memoryMarkdown = `${memoryMarkdown}\n- [${section}] ${text}`.trim();
          }
          memoryInputEl.value = '';
          renderMemoryUI();
          showToast('已写入 MEMORY.md');
        } else {
          showToast('写入记忆失败');
        }
      } catch {
        showToast('无法连接 Bridge');
      }
    });

    laterForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = laterTextEl?.value.trim() || '';
      const due = laterDueEl?.value.trim() || '';
      if (!text) return;
      try {
        const res = await apiFetch('/api/pet/later', {
          method: 'POST',
          body: JSON.stringify({ action: 'add', text, due }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (Array.isArray(data.items)) {
            laterItems = data.items;
          } else if (data.item) {
            laterItems = [data.item, ...laterItems];
          } else {
            laterItems = [{ id: data.id || `later-${Date.now()}`, text, due, done: false }, ...laterItems];
          }
          laterTextEl.value = '';
          laterDueEl.value = '';
          renderLaterUI();
          showToast('已添加到 LATER.md');
        } else {
          showToast('添加提醒失败');
        }
      } catch {
        showToast('无法连接 Bridge');
      }
    });

    // ---- New Project & Conversation Modal ----

    function setModalOpen(open) {
      modalEl?.classList.toggle('is-open', Boolean(open));
      if (open) projNameEl?.focus();
    }

    btnOpenNewProject?.addEventListener('click', () => setModalOpen(true));
    btnCloseModal?.addEventListener('click', () => setModalOpen(false));
    btnCancelModal?.addEventListener('click', () => setModalOpen(false));
    modalEl?.addEventListener('click', (ev) => {
      if (ev.target === modalEl) setModalOpen(false);
    });

    modalForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = projNameEl?.value.trim() || '';
      const folderPath = projPathEl?.value.trim() || '';
      const host = projHostEl?.value || '';
      const title = projConvTitleEl?.value.trim() || name;
      const prompt = projPromptEl?.value.trim() || '';
      if (!name || !folderPath) return;

      try {
        const projRes = await apiFetch('/api/projects/create', {
          method: 'POST',
          body: JSON.stringify({ name, folderPath, host: host || undefined }),
        });
        if (!projRes.ok) {
          showToast(`创建项目失败 (${projRes.status})`);
          return;
        }
        const projData = await projRes.json().catch(() => ({}));
        const projectId = projData.projectId || projData.id || projData.project?.id || name;

        const convRes = await apiFetch('/api/conversations/create', {
          method: 'POST',
          body: JSON.stringify({
            projectId,
            folderPath,
            host: host || undefined,
            title,
            prompt: prompt || undefined,
          }),
        });
        if (convRes.ok) {
          showToast(`已创建项目「${name}」并开启新对话`);
          modalForm.reset();
          setModalOpen(false);
          void refreshWindows();
        } else {
          showToast('项目已创建，但开启对话失败');
        }
      } catch {
        showToast('创建失败：无法连接 Bridge');
      }
    });

    // ---- SSE Live Stream ----

    let es = null;
    let reconnectTimer = 0;
    let reconnectDelay = 1200;

    function handleSseEvent(eventType, rawData) {
      let data = rawData;
      if (typeof rawData === 'string') {
        try { data = JSON.parse(rawData); } catch { return; }
      }
      if (!data || typeof data !== 'object') return;
      const type = eventType === 'message' && data.type ? data.type : eventType;

      if (type === 'state') {
        applyStateSnapshot(data);
      } else if (type === 'chat') {
        if (Array.isArray(data.messages)) setChatHistory(data.messages);
        else mergeChatMessage(data.message || data);
      } else if (type === 'emote') {
        updateMoodUI(data.anim || data.mood || data.state);
      } else if (type === 'windows') {
        windowsData = normalizeWindowsPayload(data);
        renderWindowsDrawer();
      } else if (type === 'command') {
        if (data.action === 'hide_pet') {
          petVisible = false;
          updateToggleButtons();
        } else if (data.action === 'show_pet') {
          petVisible = true;
          updateToggleButtons();
        } else if (data.action === 'pause_notify') {
          notifyPaused = true;
          updateToggleButtons();
        } else if (data.action === 'resume_notify') {
          notifyPaused = false;
          updateToggleButtons();
        } else if (data.action === 'toggle_notify_mute') {
          notifyPaused = typeof data.muted === 'boolean' ? data.muted : !notifyPaused;
          updateToggleButtons();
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
        es = new EventSource(buildEventsUrl(token));
      } catch {
        setConnectionStatus(false);
        return;
      }
      es.onopen = () => {
        reconnectDelay = 1200;
        setConnectionStatus(true);
      };
      for (const name of ['state', 'chat', 'emote', 'windows', 'command']) {
        es.addEventListener(name, (ev) => handleSseEvent(name, ev.data));
      }
      es.onmessage = (ev) => handleSseEvent('message', ev.data);
      es.onerror = () => {
        setConnectionStatus(false);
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
        if (res.ok) {
          const data = await res.json();
          applyStateSnapshot(data);
          setConnectionStatus(true);
        }
      } catch {
        setConnectionStatus(false);
      }
      void refreshWindows();
    }

    window.addEventListener('pagehide', () => {
      clearTimeout(reconnectTimer);
      if (es) {
        try { es.close(); } catch {}
      }
    });

    if (sendBtn) sendBtn.disabled = false;
    void loadInitial();
    connectEvents();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootChatApp, { once: true });
    } else {
      bootChatApp();
    }
  }
})();
