(() => {
  const MODULE_ID = 'pet-bot';
  const QUIET_TIMES = ['', '21:00', '22:00', '22:30', '23:00', '23:30', '00:00', '06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '10:00'];

  globalThis.__agyCreatePetBot = function createPetBot(env = {}) {
    const doc = env.document || (typeof document !== 'undefined' ? document : null);
    const win = env.window || (typeof window !== 'undefined' ? window : globalThis);
    const requestFn = typeof env.request === 'function' ? env.request : async () => ({ ok: false });
    const getOptions = typeof env.options === 'function' ? env.options : () => ({});
    const changeFn = typeof env.change === 'function' ? env.change : async () => {};
    const hasMod = typeof env.hasModule === 'function' ? env.hasModule : () => true;
    const isSsh = typeof env.isSsh === 'function' ? env.isSsh : () => false;
    const writeClip = typeof env.writeClipboardText === 'function' ? env.writeClipboardText : null;
    const uiText = typeof env.uiText === 'function' ? env.uiText : (zh, en) => (getOptions().language === 'en' ? en : zh);

    let disposed = false;
    let cachedStatus = null;
    let overlayState = { pet: { visible: true, mood: 'idle', anim: 'idle', bubble: '', busy: false, shellConnected: false }, windows: [], notifications: [], chat: [] };
    let overlayRoot = null;
    let overlayStyle = null;
    let petCanvas = null;
    let petWrap = null;
    let petBubbleEl = null;
    let restorePillEl = null;
    let chatPanelEl = null;
    let chatMsgsEl = null;
    let chatMoodEl = null;
    let chatInputEl = null;
    let chatSendBtn = null;
    let chatWinDrawerEl = null;
    let notifyStackEl = null;
    let chatOpen = false;
    let winDrawerOpen = false;
    let rafId = 0;
    let lastFrameMs = 0;
    let pollTimer = 0;
    let sendingChat = false;
    let dragPos = null;
    let lastRenderedChatSig = '';
    let lastRenderedNotifySig = '';
    let localDismissed = new Set();

    const MOOD_FPS = { idle: 20, working: 30, thinking: 30, waiting: 60, alert: 60, happy: 60 };
    const MOOD_LABEL = {
      idle: ['发呆中', 'Idle'],
      working: ['干活中', 'Working'],
      thinking: ['思考中', 'Thinking'],
      waiting: ['等你确认', 'Waiting'],
      alert: ['有异常', 'Alert'],
      happy: ['完成啦', 'Happy']
    };
    const MOOD_ACCENT = {
      idle: '#60a5fa',
      working: '#34d399',
      thinking: '#a78bfa',
      waiting: '#fbbf24',
      alert: '#f87171',
      happy: '#38bdf8'
    };

    function isActive() {
      if (disposed || !hasMod(MODULE_ID)) return false;
      const opts = getOptions();
      return Boolean(opts.enabled !== false && opts.petBotEnabled === true);
    }

    function canMountDom() {
      return Boolean(doc && doc.body && typeof doc.createElement === 'function' && !isSsh());
    }

    function stopAnimLoop() {
      if (rafId && typeof win?.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(rafId); } catch {}
      }
      rafId = 0;
    }

    function stopOverlayPoll() {
      if (pollTimer) {
        try { clearInterval(pollTimer); } catch {}
        pollTimer = 0;
      }
    }

    function destroyOverlay() {
      stopAnimLoop();
      stopOverlayPoll();
      try { overlayRoot?.remove?.(); } catch {}
      try { overlayStyle?.remove?.(); } catch {}
      overlayRoot = null;
      overlayStyle = null;
      petCanvas = null;
      petWrap = null;
      petBubbleEl = null;
      restorePillEl = null;
      chatPanelEl = null;
      chatMsgsEl = null;
      chatMoodEl = null;
      chatInputEl = null;
      chatSendBtn = null;
      chatWinDrawerEl = null;
      notifyStackEl = null;
      lastRenderedChatSig = '';
      lastRenderedNotifySig = '';
    }

    function loadSavedPos() {
      try {
        const raw = win?.localStorage?.getItem?.('agy-pet-inwin-pos');
        if (!raw) return null;
        const p = JSON.parse(raw);
        if (Number.isFinite(p?.right) && Number.isFinite(p?.bottom)) return p;
      } catch {}
      return null;
    }

    function savePos(pos) {
      try { win?.localStorage?.setItem?.('agy-pet-inwin-pos', JSON.stringify(pos)); } catch {}
    }

    function buildLowPolyFox(t, mood) {
      const bounce = mood === 'happy' ? Math.abs(Math.sin(t * 7.5)) * 0.28
        : mood === 'waiting' ? Math.abs(Math.sin(t * 5.2)) * 0.18
        : mood === 'working' ? Math.sin(t * 6.0) * 0.05
        : Math.sin(t * 2.1) * 0.045;
      const shakeX = mood === 'alert' ? Math.sin(t * 22) * 0.09 : 0;
      const yaw = mood === 'thinking' ? Math.sin(t * 1.8) * 0.36
        : mood === 'working' ? Math.sin(t * 3.2) * 0.14
        : Math.sin(t * 0.9) * 0.28;
      const pitch = mood === 'thinking' ? 0.14 : mood === 'working' ? 0.18 : Math.sin(t * 1.4) * 0.06;
      const accent = MOOD_ACCENT[mood] || MOOD_ACCENT.idle;
      const tris = [];
      const addBox = (cx, cy, cz, sx, sy, sz, color) => {
        const hx = sx / 2, hy = sy / 2, hz = sz / 2;
        const v = [
          [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
          [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
          [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz],
          [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]
        ];
        const faces = [
          [4, 5, 6, 7], [1, 0, 3, 2], [0, 4, 7, 3],
          [5, 1, 2, 6], [3, 7, 6, 2], [0, 1, 5, 4]
        ];
        for (const [a, b, c, d] of faces) {
          tris.push([v[a], v[b], v[c], color], [v[a], v[c], v[d], color]);
        }
      };
      const addPyramid = (cx, cy, cz, rx, ry, rz, color) => {
        const tip = [cx, cy + ry, cz];
        const b0 = [cx - rx, cy, cz - rz], b1 = [cx + rx, cy, cz - rz];
        const b2 = [cx + rx, cy, cz + rz], b3 = [cx - rx, cy, cz + rz];
        tris.push([b0, b1, tip, color], [b1, b2, tip, color], [b2, b3, tip, color], [b3, b0, tip, color]);
      };

      const bodyY = -0.35 + bounce;
      const headY = 0.28 + bounce + (mood === 'working' ? Math.sin(t * 8) * 0.04 : 0);
      addBox(shakeX, bodyY, 0, 0.78, 0.62, 0.62, '#f8fafc');
      addBox(shakeX, bodyY - 0.05, 0.24, 0.44, 0.36, 0.2, accent);
      addBox(shakeX, headY, 0.04, 0.92, 0.72, 0.78, '#ffffff');
      addBox(shakeX, headY - 0.14, 0.46, 0.36, 0.22, 0.24, '#e2e8f0');
      addBox(shakeX, headY - 0.11, 0.59, 0.12, 0.08, 0.08, '#1e293b');
      // Cute cheek blushes on front face (+Z)
      addBox(shakeX - 0.31, headY - 0.1, 0.43, 0.14, 0.07, 0.04, '#fda4af');
      addBox(shakeX + 0.31, headY - 0.1, 0.43, 0.14, 0.07, 0.04, '#fda4af');
      const earWag = mood === 'waiting' || mood === 'happy' ? Math.sin(t * 9) * 0.08 : 0;
      addPyramid(shakeX - 0.3, headY + 0.34 + earWag, -0.02, 0.18, 0.44, 0.18, '#fb923c');
      addPyramid(shakeX + 0.3, headY + 0.34 - earWag, -0.02, 0.18, 0.44, 0.18, '#fb923c');
      const blink = Math.sin(t * 0.9) > 0.96 ? 0.03 : 0.14;
      addBox(shakeX - 0.22, headY + 0.06, 0.44, 0.14, blink, 0.06, '#0f172a');
      addBox(shakeX + 0.22, headY + 0.06, 0.44, 0.14, blink, 0.06, '#0f172a');
      if (blink > 0.05) {
        addBox(shakeX - 0.19, headY + 0.09, 0.475, 0.045, 0.045, 0.02, '#ffffff');
        addBox(shakeX + 0.25, headY + 0.09, 0.475, 0.045, 0.045, 0.02, '#ffffff');
      }
      const pawLift = mood === 'waiting' ? Math.abs(Math.sin(t * 7)) * 0.32 : mood === 'working' ? Math.sin(t * 14) * 0.09 : 0;
      addBox(shakeX - 0.46, bodyY + 0.02 + pawLift, 0.16, 0.18, 0.34, 0.18, '#fed7aa');
      addBox(shakeX + 0.46, bodyY + 0.02 + (mood === 'working' ? -pawLift : 0), 0.16, 0.18, 0.34, 0.18, '#fed7aa');
      const tailSwing = Math.sin(t * (mood === 'happy' ? 10 : 3.2)) * 0.28;
      addBox(shakeX + tailSwing, bodyY + 0.05, -0.52, 0.34, 0.38, 0.52, '#fb923c');
      addBox(shakeX + tailSwing * 1.25, bodyY + 0.18, -0.76, 0.22, 0.22, 0.22, '#ffffff');
      const orbitA = t * (mood === 'thinking' ? 3.5 : 1.8);
      addBox(shakeX + Math.cos(orbitA) * 0.82, headY + 0.58 + Math.sin(t * 3) * 0.06, Math.sin(orbitA) * 0.42, 0.14, 0.14, 0.14, accent);
      if (mood === 'thinking' || mood === 'working') {
        addBox(shakeX + Math.cos(orbitA + 2.1) * 0.82, headY + 0.5 + Math.cos(t * 3) * 0.06, Math.sin(orbitA + 2.1) * 0.42, 0.11, 0.11, 0.11, '#38bdf8');
      }
      return { tris, yaw, pitch, accent };
    }

    function shadeColor(hex, factor) {
      const n = parseInt(hex.slice(1), 16);
      const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
      const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
      const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
      return `rgb(${r},${g},${b})`;
    }

    function renderPetFrame(nowMs) {
      rafId = 0;
      if (disposed || !petCanvas || !isActive()) return;
      const opts = getOptions();
      if (opts.petVisible === false || overlayState?.pet?.visible === false || overlayState?.pet?.shellConnected || doc?.hidden) return;
      const mood = String(overlayState?.pet?.mood || 'idle');
      const targetFps = MOOD_FPS[mood] || 20;
      const minInterval = 1000 / targetFps;
      if (nowMs - lastFrameMs >= minInterval) {
        lastFrameMs = nowMs;
        const ctx2d = petCanvas.getContext?.('2d');
        if (ctx2d) {
          const w = petCanvas.width, h = petCanvas.height;
          ctx2d.clearRect(0, 0, w, h);
          const t = nowMs / 1000;
          const { tris, yaw, pitch, accent } = buildLowPolyFox(t, mood);
          const cy = Math.cos(yaw), sy = Math.sin(yaw);
          const cp = Math.cos(pitch), sp = Math.sin(pitch);
          // Camera sits at (0, 0, +3.4) looking toward -Z, so +Z (face, eyes, nose) is closest to camera.
          const proj = p => {
            const x1 = p[0] * cy + p[2] * sy;
            const z1 = -p[0] * sy + p[2] * cy;
            const y2 = p[1] * cp - z1 * sp;
            const z2 = p[1] * sp + z1 * cp;
            const depth = Math.max(0.8, 3.4 - z2);
            const scale = (w * 0.92) / depth;
            return [w / 2 + x1 * scale, h * 0.56 - y2 * scale, depth, x1, y2, z2];
          };
          const projected = [];
          for (const [a, b, c, color] of tris) {
            const pa = proj(a), pb = proj(b), pc = proj(c);
            const ux = pb[3] - pa[3], uy = pb[4] - pa[4], uz = pb[5] - pa[5];
            const vx = pc[3] - pa[3], vy = pc[4] - pa[4], vz = pc[5] - pa[5];
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const len = Math.hypot(nx, ny, nz) || 1;
            const light = Math.max(0.5, Math.min(1.15, 0.62 + (nx / len) * 0.22 + (ny / len) * 0.30 + Math.abs(nz / len) * 0.24));
            projected.push({ pa, pb, pc, depth: (pa[2] + pb[2] + pc[2]) / 3, fill: shadeColor(color, light) });
          }
          // Painter's algorithm: largest depth (farthest, tail) drawn first; smallest depth (closest, face) drawn last on top.
          projected.sort((a, b) => b.depth - a.depth);
          ctx2d.save();
          ctx2d.globalAlpha = 0.22;
          ctx2d.fillStyle = accent;
          ctx2d.beginPath();
          ctx2d.ellipse(w / 2, h * 0.84, 34, 9, 0, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.restore();
          for (const f of projected) {
            ctx2d.beginPath();
            ctx2d.moveTo(f.pa[0], f.pa[1]);
            ctx2d.lineTo(f.pb[0], f.pb[1]);
            ctx2d.lineTo(f.pc[0], f.pc[1]);
            ctx2d.closePath();
            ctx2d.fillStyle = f.fill;
            ctx2d.fill();
            ctx2d.strokeStyle = 'rgba(15,23,42,0.12)';
            ctx2d.lineWidth = 0.7;
            ctx2d.stroke();
          }
        }
      }
      if (typeof win?.requestAnimationFrame === 'function') {
        rafId = win.requestAnimationFrame(renderPetFrame);
      }
    }

    function ensureAnimLoop() {
      const opts = getOptions();
      const shouldRun = isActive() && petCanvas && opts.petVisible !== false && overlayState?.pet?.visible !== false && !overlayState?.pet?.shellConnected && !doc?.hidden;
      if (!shouldRun) {
        stopAnimLoop();
        return;
      }
      if (!rafId && typeof win?.requestAnimationFrame === 'function') {
        rafId = win.requestAnimationFrame(renderPetFrame);
      }
    }

    function syncOverlayViews() {
      if (!overlayRoot) return;
      const opts = getOptions();
      const pet = overlayState?.pet || {};
      const visible = opts.petVisible !== false && pet.visible !== false;
      const shellConnected = Boolean(pet.shellConnected || cachedStatus?.shellConnected);
      if (shellConnected) {
        destroyOverlay();
        return;
      }
      if (petWrap) petWrap.style.display = visible ? 'flex' : 'none';
      if (restorePillEl) restorePillEl.style.display = visible ? 'none' : 'flex';
      if (petBubbleEl) {
        const bText = String(pet.bubble || '').trim();
        petBubbleEl.textContent = bText;
        petBubbleEl.style.display = bText && visible ? 'block' : 'none';
      }
      if (chatPanelEl) chatPanelEl.style.display = chatOpen ? 'flex' : 'none';
      if (chatMoodEl) {
        const m = String(pet.mood || 'idle');
        const pair = MOOD_LABEL[m] || MOOD_LABEL.idle;
        chatMoodEl.textContent = pet.busy ? uiText('思考中…', 'Thinking…') : uiText(pair[0], pair[1]);
        chatMoodEl.style.borderColor = MOOD_ACCENT[m] || MOOD_ACCENT.idle;
      }
      if (chatSendBtn) chatSendBtn.disabled = Boolean(sendingChat || pet.busy);

      if (chatMsgsEl) {
        const msgs = Array.isArray(overlayState?.chat) ? overlayState.chat.slice(-40) : [];
        const sig = JSON.stringify(msgs.map(m => [m.id, m.role, m.text])) + `|busy:${Boolean(pet.busy)}`;
        if (sig !== lastRenderedChatSig) {
          lastRenderedChatSig = sig;
          chatMsgsEl.replaceChildren();
          if (!msgs.length) {
            const empty = doc.createElement('div');
            empty.className = 'agy-pet-empty';
            empty.textContent = uiText('你好！我是你的 3D 伴侣，直接在这里跟我聊天，或让我巡检多窗口、新建项目和对话。', 'Hi! Chat with me here, or ask me to inspect windows and create projects/conversations.');
            chatMsgsEl.appendChild(empty);
          } else {
            for (const m of msgs) {
              const row = doc.createElement('div');
              row.className = m.role === 'user' ? 'agy-pet-msg agy-pet-msg-user' : 'agy-pet-msg agy-pet-msg-bot';
              row.textContent = String(m.text || '');
              chatMsgsEl.appendChild(row);
            }
          }
          if (pet.busy) {
            const typing = doc.createElement('div');
            typing.className = 'agy-pet-msg agy-pet-msg-bot agy-pet-typing';
            typing.textContent = uiText('伴侣正在思考回复…', 'Thinking…');
            chatMsgsEl.appendChild(typing);
          }
          chatMsgsEl.scrollTop = chatMsgsEl.scrollHeight;
        }
      }

      if (chatWinDrawerEl) {
        chatWinDrawerEl.style.display = winDrawerOpen ? 'flex' : 'none';
        if (winDrawerOpen) {
          chatWinDrawerEl.replaceChildren();
          const wins = Array.isArray(overlayState?.windows) ? overlayState.windows : [];
          if (!wins.length) {
            const d = doc.createElement('div');
            d.className = 'agy-pet-empty';
            d.textContent = uiText('暂无窗口数据', 'No windows');
            chatWinDrawerEl.appendChild(d);
          } else {
            for (const w of wins.slice(0, 8)) {
              const item = doc.createElement('div');
              item.className = 'agy-pet-win-row';
              const info = doc.createElement('span');
              const label = w.host || uiText('本机', 'Local');
              const runCount = Number(w.counts?.running) || 0;
              const waitCount = Number(w.counts?.waiting) || 0;
              info.textContent = `${label} (${w.open ? `${runCount}运行/${waitCount}等待` : uiText('未打开', 'Closed')})`;
              const btn = doc.createElement('button');
              btn.type = 'button';
              btn.className = 'agy-pet-mini-btn';
              btn.textContent = w.open ? uiText('切窗', 'Focus') : uiText('打开', 'Open');
              btn.onclick = () => { void requestFn('petBot.focusWindow', { host: w.host || '', targetId: w.targetId || '' }).catch(() => {}); };
              item.append(info, btn);
              chatWinDrawerEl.appendChild(item);
            }
          }
        }
      }

      if (notifyStackEl) {
        const mode = opts.petNotifyMode || 'card';
        const rawNotes = mode === 'card' && Array.isArray(overlayState?.notifications)
          ? overlayState.notifications.filter(n => n && !n.dismissed && !localDismissed.has(n.id)).slice(0, 3)
          : [];
        const nSig = JSON.stringify(rawNotes.map(n => [n.id, n.title, n.body, n.severity]));
        if (nSig !== lastRenderedNotifySig) {
          lastRenderedNotifySig = nSig;
          notifyStackEl.replaceChildren();
          for (const n of rawNotes) {
            const card = doc.createElement('div');
            card.className = `agy-pet-toast agy-pet-toast-${String(n.severity || 'info')}`;
            const head = doc.createElement('div');
            head.className = 'agy-pet-toast-head';
            const title = doc.createElement('strong');
            title.textContent = String(n.title || 'Antigravity Pet');
            const closeBtn = doc.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'agy-pet-toast-x';
            closeBtn.textContent = '×';
            closeBtn.onclick = () => {
              localDismissed.add(n.id);
              void requestFn('petBot.dismissNotify', { id: n.id }).catch(() => {});
              syncOverlayViews();
            };
            head.append(title, closeBtn);
            const body = doc.createElement('div');
            body.className = 'agy-pet-toast-body';
            body.textContent = String(n.body || '');
            const acts = doc.createElement('div');
            acts.className = 'agy-pet-toast-acts';
            const openBtn = doc.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'agy-pet-mini-btn';
            openBtn.textContent = uiText('打开对话', 'Open chat');
            openBtn.onclick = () => { chatOpen = true; syncOverlayViews(); };
            acts.appendChild(openBtn);
            if (n.host || n.cascadeId) {
              const jumpBtn = doc.createElement('button');
              jumpBtn.type = 'button';
              jumpBtn.className = 'agy-pet-mini-btn';
              jumpBtn.textContent = uiText('跳转窗口', 'Jump');
              jumpBtn.onclick = () => { void requestFn('petBot.focusWindow', { host: n.host || '', targetId: n.targetId || '', cascadeId: n.cascadeId || '' }).catch(() => {}); };
              acts.appendChild(jumpBtn);
            }
            card.append(head, body, acts);
            notifyStackEl.appendChild(card);
          }
        }
      }

      ensureAnimLoop();
    }

    async function refreshOverlayState() {
      if (disposed || !isActive()) return;
      try {
        const st = await requestFn('petBot.state');
        if (st && typeof st === 'object' && !disposed) {
          overlayState = st;
          if (st.pet?.shellConnected) {
            destroyOverlay();
            return;
          }
          syncOverlayViews();
        }
      } catch {}
    }

    function ensureOverlayMounted() {
      if (!canMountDom() || !isActive() || cachedStatus?.shellConnected || overlayState?.pet?.shellConnected) {
        destroyOverlay();
        return;
      }
      if (!overlayRoot) {
        overlayStyle = doc.createElement('style');
        overlayStyle.dataset.agyPowertoolsRoot = 'pet-bot-style';
        overlayStyle.textContent = `
[data-agy-powertools-root="pet-bot-overlay"]{position:fixed;inset:0;pointer-events:none;z-index:9998;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.agy-pet-wrap{position:fixed;display:flex;flex-direction:column;align-items:center;gap:4px;pointer-events:auto;user-select:none;cursor:grab}
.agy-pet-wrap:active{cursor:grabbing}
.agy-pet-canvas{width:132px;height:148px;display:block;filter:drop-shadow(0 10px 18px rgba(15,23,42,.28))}
.agy-pet-bubble{max-width:220px;padding:6px 10px;border-radius:12px;font-size:12px;line-height:1.4;background:var(--card,#1e293b);color:var(--foreground,#f8fafc);border:1px solid var(--border,rgba(148,163,184,.28));box-shadow:0 8px 22px rgba(0,0,0,.22);word-break:break-word}
.agy-pet-bar{display:flex;gap:4px;opacity:0;transition:opacity .15s;background:rgba(15,23,42,.72);padding:3px 6px;border-radius:999px;backdrop-filter:blur(8px)}
.agy-pet-wrap:hover .agy-pet-bar{opacity:1}
.agy-pet-bar button,.agy-pet-mini-btn{border:1px solid rgba(148,163,184,.3);background:rgba(30,41,59,.85);color:#f8fafc;border-radius:999px;font-size:11px;padding:2px 8px;cursor:pointer}
.agy-pet-bar button:hover,.agy-pet-mini-btn:hover{background:#2563eb;border-color:#3b82f6}
.agy-pet-restore{position:fixed;right:18px;bottom:18px;pointer-events:auto;display:flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid var(--border,rgba(148,163,184,.35));background:var(--card,#1e293b);color:var(--foreground,#f8fafc);font-size:12px;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.22)}
.agy-pet-chat{position:fixed;right:20px;bottom:176px;width:360px;max-width:calc(100vw - 32px);height:460px;max-height:calc(100vh - 200px);pointer-events:auto;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:var(--background,#0f172a);color:var(--foreground,#f8fafc);border:1px solid var(--border,rgba(148,163,184,.28));box-shadow:0 18px 42px rgba(0,0,0,.38)}
.agy-pet-chat-head{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:10px 12px;border-bottom:1px solid var(--border,rgba(148,163,184,.2));background:var(--card,#1e293b)}
.agy-pet-mood{font-size:11px;padding:1px 7px;border-radius:999px;border:1px solid #60a5fa}
.agy-pet-msgs{flex:1;overflow-y:auto;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.agy-pet-empty{font-size:12px;opacity:.72;text-align:center;padding:14px 8px}
.agy-pet-msg{max-width:86%;padding:8px 10px;border-radius:12px;font-size:12.5px;line-height:1.45;white-space:pre-wrap;word-break:break-word}
.agy-pet-msg-user{align-self:flex-end;background:#2563eb;color:#fff}
.agy-pet-msg-bot{align-self:flex-start;background:var(--card,#1e293b);border:1px solid var(--border,rgba(148,163,184,.2))}
.agy-pet-typing{opacity:.75;font-style:italic}
.agy-pet-wins{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border-top:1px solid var(--border,rgba(148,163,184,.2));max-height:130px;overflow-y:auto;background:var(--card,#1e293b)}
.agy-pet-win-row{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px}
.agy-pet-input-row{display:flex;gap:6px;padding:8px 10px;border-top:1px solid var(--border,rgba(148,163,184,.2));background:var(--card,#1e293b)}
.agy-pet-input{flex:1;resize:none;border-radius:8px;padding:6px 8px;font-size:12.5px;background:var(--background,#0f172a);color:var(--foreground,#f8fafc);border:1px solid var(--border,rgba(148,163,184,.3));outline:none}
.agy-pet-notify-stack{position:fixed;right:18px;bottom:18px;display:flex;flex-direction:column;gap:8px;width:300px;pointer-events:none;z-index:9999}
.agy-pet-toast{pointer-events:auto;padding:10px 12px;border-radius:12px;background:var(--card,#1e293b);color:var(--foreground,#f8fafc);border:1px solid var(--border,rgba(148,163,184,.3));box-shadow:0 12px 28px rgba(0,0,0,.32);display:flex;flex-direction:column;gap:6px}
.agy-pet-toast-error,.agy-pet-toast-alert{border-left:3px solid #f87171}
.agy-pet-toast-warn,.agy-pet-toast-waiting{border-left:3px solid #fbbf24}
.agy-pet-toast-success{border-left:3px solid #34d399}
.agy-pet-toast-head{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12.5px}
.agy-pet-toast-x{border:0;background:transparent;color:inherit;cursor:pointer;font-size:15px;line-height:1}
.agy-pet-toast-body{font-size:12px;opacity:.88;word-break:break-word}
.agy-pet-toast-acts{display:flex;gap:6px}
`;
        doc.head?.appendChild(overlayStyle);

        overlayRoot = doc.createElement('div');
        overlayRoot.dataset.agyPowertoolsRoot = 'pet-bot-overlay';

        petWrap = doc.createElement('div');
        petWrap.className = 'agy-pet-wrap';
        dragPos = loadSavedPos() || { right: 20, bottom: 24 };
        petWrap.style.right = `${dragPos.right}px`;
        petWrap.style.bottom = `${dragPos.bottom}px`;

        petBubbleEl = doc.createElement('div');
        petBubbleEl.className = 'agy-pet-bubble';
        petBubbleEl.style.display = 'none';

        petCanvas = doc.createElement('canvas');
        petCanvas.className = 'agy-pet-canvas';
        petCanvas.width = 264;
        petCanvas.height = 296;

        const bar = doc.createElement('div');
        bar.className = 'agy-pet-bar';
        const bChat = doc.createElement('button');
        bChat.type = 'button';
        bChat.textContent = uiText('对话', 'Chat');
        bChat.onclick = e => { e.stopPropagation(); chatOpen = !chatOpen; syncOverlayViews(); };
        const bHide = doc.createElement('button');
        bHide.type = 'button';
        bHide.textContent = uiText('隐藏', 'Hide');
        bHide.onclick = e => { e.stopPropagation(); void togglePetVisibility(false); };
        const bPop = doc.createElement('button');
        bPop.type = 'button';
        bPop.textContent = uiText('独立页', 'Pop out');
        bPop.onclick = e => { e.stopPropagation(); void openPetPage(); };
        bar.append(bChat, bHide, bPop);

        let dragging = false, moved = false, startX = 0, startY = 0, origRight = 20, origBottom = 24;
        petWrap.addEventListener('pointerdown', e => {
          if (e.target?.closest?.('button')) return;
          dragging = true; moved = false;
          startX = e.clientX; startY = e.clientY;
          origRight = dragPos.right; origBottom = dragPos.bottom;
          try { petWrap.setPointerCapture?.(e.pointerId); } catch {}
        });
        petWrap.addEventListener('pointermove', e => {
          if (!dragging) return;
          const dx = e.clientX - startX, dy = e.clientY - startY;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
          dragPos = {
            right: Math.max(8, Math.min((win.innerWidth || 1200) - 140, origRight - dx)),
            bottom: Math.max(8, Math.min((win.innerHeight || 800) - 160, origBottom - dy))
          };
          petWrap.style.right = `${dragPos.right}px`;
          petWrap.style.bottom = `${dragPos.bottom}px`;
        });
        petWrap.addEventListener('pointerup', () => {
          if (!dragging) return;
          dragging = false;
          if (moved) savePos(dragPos);
          else { chatOpen = !chatOpen; syncOverlayViews(); }
        });

        petWrap.append(petBubbleEl, petCanvas, bar);

        restorePillEl = doc.createElement('button');
        restorePillEl.type = 'button';
        restorePillEl.className = 'agy-pet-restore';
        restorePillEl.textContent = uiText('🐾 伴侣对话', '🐾 Pet Chat');
        restorePillEl.style.display = 'none';
        restorePillEl.onclick = () => { chatOpen = !chatOpen; syncOverlayViews(); };

        chatPanelEl = doc.createElement('div');
        chatPanelEl.className = 'agy-pet-chat';
        chatPanelEl.style.display = 'none';
        const head = doc.createElement('div');
        head.className = 'agy-pet-chat-head';
        const left = doc.createElement('div');
        left.style.cssText = 'display:flex;align-items:center;gap:6px';
        const titleEl = doc.createElement('strong');
        titleEl.style.fontSize = '13px';
        titleEl.textContent = uiText('🐾 伴侣单聊', '🐾 Pet Bot');
        chatMoodEl = doc.createElement('span');
        chatMoodEl.className = 'agy-pet-mood';
        left.append(titleEl, chatMoodEl);
        const right = doc.createElement('div');
        right.style.cssText = 'display:flex;align-items:center;gap:4px';
        const btnWins = doc.createElement('button');
        btnWins.type = 'button';
        btnWins.className = 'agy-pet-mini-btn';
        btnWins.textContent = uiText('窗口', 'Windows');
        btnWins.onclick = () => {
          winDrawerOpen = !winDrawerOpen;
          if (winDrawerOpen) void refreshOverlayState();
          syncOverlayViews();
        };
        const btnVis = doc.createElement('button');
        btnVis.type = 'button';
        btnVis.className = 'agy-pet-mini-btn';
        btnVis.textContent = uiText('显隐宠', '3D');
        btnVis.onclick = () => {
          const cur = getOptions().petVisible !== false && overlayState?.pet?.visible !== false;
          void togglePetVisibility(!cur);
        };
        const btnWeb = doc.createElement('button');
        btnWeb.type = 'button';
        btnWeb.className = 'agy-pet-mini-btn';
        btnWeb.textContent = uiText('大窗', 'Web');
        btnWeb.onclick = () => { void openChat({ forceBrowser: true }); };
        const btnClose = doc.createElement('button');
        btnClose.type = 'button';
        btnClose.className = 'agy-pet-toast-x';
        btnClose.textContent = '×';
        btnClose.onclick = () => { chatOpen = false; syncOverlayViews(); };
        right.append(btnWins, btnVis, btnWeb, btnClose);
        head.append(left, right);

        chatMsgsEl = doc.createElement('div');
        chatMsgsEl.className = 'agy-pet-msgs';
        chatWinDrawerEl = doc.createElement('div');
        chatWinDrawerEl.className = 'agy-pet-wins';
        chatWinDrawerEl.style.display = 'none';

        const inputRow = doc.createElement('div');
        inputRow.className = 'agy-pet-input-row';
        chatInputEl = doc.createElement('textarea');
        chatInputEl.className = 'agy-pet-input';
        chatInputEl.rows = 2;
        chatInputEl.placeholder = uiText('直接和伴侣聊天，Enter 发送…', 'Chat with pet, Enter to send…');
        chatSendBtn = doc.createElement('button');
        chatSendBtn.type = 'button';
        chatSendBtn.className = 'agy-pet-mini-btn';
        chatSendBtn.textContent = uiText('发送', 'Send');
        const submitChat = async () => {
          const text = String(chatInputEl?.value || '').trim();
          if (!text || sendingChat) return;
          sendingChat = true;
          chatInputEl.value = '';
          syncOverlayViews();
          try {
            await requestFn('petBot.chat', { text });
            await refreshOverlayState();
          } catch (err) {
            overlayState = {
              ...overlayState,
              pet: { ...(overlayState.pet || {}), busy: false, mood: 'alert', bubble: String(err?.message || err || '发送失败').slice(0, 80) },
              chat: [...(overlayState.chat || []), { id: `err_${Date.now()}`, role: 'assistant', text: `发送失败: ${String(err?.message || err)}` }]
            };
          } finally {
            sendingChat = false;
            syncOverlayViews();
          }
        };
        chatSendBtn.onclick = () => { void submitChat(); };
        chatInputEl.addEventListener('keydown', e => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void submitChat();
          }
        });
        inputRow.append(chatInputEl, chatSendBtn);
        chatPanelEl.append(head, chatMsgsEl, chatWinDrawerEl, inputRow);

        notifyStackEl = doc.createElement('div');
        notifyStackEl.className = 'agy-pet-notify-stack';

        overlayRoot.append(petWrap, restorePillEl, chatPanelEl, notifyStackEl);
        doc.body.appendChild(overlayRoot);
      }

      syncOverlayViews();
      void refreshOverlayState();
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          if (!doc?.hidden) void refreshOverlayState();
        }, 2500);
      }
    }

    async function fetchStatus() {
      if (disposed) return null;
      const res = await requestFn('petBot.status');
      if (res && typeof res === 'object') cachedStatus = res;
      return res;
    }

    async function openChat({ forceBrowser = false } = {}) {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.openChat');
      if (res && typeof res === 'object') cachedStatus = res;
      if (!forceBrowser && !res?.shellConnected && canMountDom() && isActive()) {
        ensureOverlayMounted();
        chatOpen = true;
        syncOverlayViews();
        return res;
      }
      if (res?.chatUrl && (!res.shellConnected || forceBrowser) && typeof win?.open === 'function') {
        try { win.open(res.chatUrl, '_blank', 'noopener,noreferrer'); } catch {}
      }
      return res;
    }

    async function openPetPage() {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.openPet');
      if (res && typeof res === 'object') cachedStatus = res;
      if (res?.petUrl && !res.shellConnected && typeof win?.open === 'function') {
        const sep = res.petUrl.includes('?') ? '&' : '?';
        try { win.open(`${res.petUrl}${sep}preview=1`, '_blank', 'noopener,noreferrer'); } catch {}
      }
      return res;
    }

    async function togglePetVisibility(visible) {
      if (disposed) return { ok: false };
      const payload = typeof visible === 'boolean' ? { visible } : {};
      const res = await requestFn('petBot.toggleVisibility', payload);
      if (res && typeof res === 'object') {
        cachedStatus = res;
        overlayState = { ...overlayState, pet: { ...(overlayState.pet || {}), visible: Boolean(res.visible) } };
        if (typeof res.visible === 'boolean') {
          try { void changeFn({ petVisible: res.visible }); } catch {}
        }
      }
      syncOverlayViews();
      return res;
    }

    async function syncWorkspace() {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.syncWorkspace');
      return res;
    }

    async function revealWorkspace() {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.revealWorkspace');
      return res;
    }

    async function testNotify() {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.testNotify');
      void refreshOverlayState();
      return res;
    }

    function syncOptions() {
      if (disposed) return;
      if (!isActive()) {
        cachedStatus = null;
        destroyOverlay();
        return;
      }
      ensureOverlayMounted();
    }

    if (canMountDom()) {
      doc.addEventListener?.('visibilitychange', () => ensureAnimLoop());
      if (isActive()) ensureOverlayMounted();
    }

    function renderSettingsSection(api) {
      if (disposed || !api || !api.h) return null;
      const { R, h, t = s => s, text = uiText, settingsSection, Select, UP, TP, Uy } = api;
      const opts = api.options || getOptions();
      const clipFn = typeof api.writeClipboardText === 'function' ? api.writeClipboardText : writeClip;
      const useState = R?.useState;
      const useEffect = R?.useEffect;

      const [status, setStatus] = useState ? useState(() => cachedStatus) : [cachedStatus, () => {}];
      const [busyAction, setBusyAction] = useState ? useState('') : ['', () => {}];
      const [feedback, setFeedback] = useState ? useState('') : ['', () => {}];
      const [wsInput, setWsInput] = useState ? useState(() => String(opts.petWorkspaceDir || '')) : [String(opts.petWorkspaceDir || ''), () => {}];

      if (useEffect) {
        useEffect(() => {
          setWsInput(String(opts.petWorkspaceDir || ''));
        }, [opts.petWorkspaceDir]);
        useEffect(() => {
          let cancelled = false;
          void fetchStatus().then(res => {
            if (!cancelled && res) setStatus(res);
          }).catch(() => {});
          return () => { cancelled = true; };
        }, [opts.petBotEnabled, opts.petVisible, opts.petNotifyMode, opts.petWorkspaceDir]);
      }

      const runAction = async (key, fn, okMsg) => {
        setBusyAction(key);
        setFeedback('');
        try {
          const res = await fn();
          const latest = await fetchStatus().catch(() => null);
          if (latest) setStatus(latest);
          else if (res && typeof res === 'object' && 'running' in res) setStatus(res);
          if (okMsg) setFeedback(okMsg);
        } catch (err) {
          setFeedback(String(err?.message || err || text('操作失败', 'Action failed')));
        } finally {
          setBusyAction('');
        }
      };

      const renderBtn = (label, onClick, { testId, disabled = false, primary = false } = {}) => {
        if (Uy) {
          return h(Uy, {
            key: testId || label,
            variant: primary ? 'primary' : 'secondary',
            size: 'sm',
            disabled,
            'data-testid': testId,
            onClick
          }, label);
        }
        return h('button', {
          key: testId || label,
          type: 'button',
          className: primary ? 'pt-btn pt-btn-primary' : 'pt-btn',
          disabled,
          'data-testid': testId,
          onClick
        }, label);
      };

      const toggle = api.toggle || ((key, label, description) => h(UP, {
        key,
        label: t(label),
        description,
        'data-testid': `agy-setting-row-${key}`,
        rightElement: h('input', {
          type: 'checkbox',
          checked: Boolean(opts[key]),
          onChange: ev => { void changeFn({ [key]: Boolean(ev?.target?.checked) }); },
          'aria-label': t(label),
          'data-testid': `agy-setting-${key}`
        })
      }));

      const running = Boolean(status?.running);
      const bridgeUrl = status?.chatUrl || status?.url || '';
      const sshNotice = isSsh()
        ? h('div', {
            className: 'pt-acct-warn-box',
            role: 'status',
            'data-testid': 'agy-pet-bot-ssh-notice'
          }, h('span', null, text('3D 桌面伴侣由本机 Sidecar 统一托管，自动跨本机与 SSH 窗口监控。', 'The 3D companion bridge runs on the local Sidecar and monitors local and SSH windows together.')))
        : null;

      const statusBanner = h('div', {
        className: 'pt-card',
        'data-testid': 'agy-pet-bot-status-card',
        style: { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 10 }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', {
              style: {
                display: 'inline-block',
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: running ? '#10b981' : '#94a3b8'
              }
            }),
            h('strong', { style: { fontSize: 13 } }, running
              ? text(`本地桥接运行中 (${status.url})`, `Local bridge running (${status.url})`)
              : text('本地桥接未启动（开启下方总开关后自动启动）', 'Local bridge stopped (enable below to start)'))
          ),
          status?.mood && running && h('span', {
            className: 'pt-pill',
            'data-testid': 'agy-pet-bot-mood-pill',
            style: { fontSize: 11, padding: '2px 8px' }
          }, `${text('状态', 'Mood')}: ${status.mood}`)
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          renderBtn(
            text('打开独立对话框', 'Open standalone chat'),
            () => void runAction('chat', () => openChat({ forceBrowser: true }), text('已发送打开对话框指令', 'Opened standalone chat')),
            { testId: 'agy-pet-open-chat', disabled: !opts.petBotEnabled || Boolean(busyAction), primary: true }
          ),
          renderBtn(
            text('打开 3D 宠物独立页', 'Open 3D pet page'),
            () => void runAction('petPage', openPetPage, text('已打开 3D 宠物独立预览页', 'Opened 3D pet preview page')),
            { testId: 'agy-pet-open-page', disabled: !opts.petBotEnabled || Boolean(busyAction) }
          ),
          renderBtn(
            opts.petVisible !== false ? text('隐藏 3D 宠物', 'Hide 3D pet') : text('显示 3D 宠物', 'Show 3D pet'),
            () => void runAction('vis', () => togglePetVisibility(opts.petVisible === false), text('已切换 3D 宠物显隐', 'Toggled 3D pet visibility')),
            { testId: 'agy-pet-toggle-visible', disabled: !opts.petBotEnabled || Boolean(busyAction) }
          ),
          renderBtn(
            text('打开工作区目录', 'Reveal workspace'),
            () => void runAction('reveal', revealWorkspace, text('已打开宠物工作区目录', 'Revealed pet workspace folder')),
            { testId: 'agy-pet-reveal-workspace', disabled: Boolean(busyAction) }
          ),
          renderBtn(
            text('同步工作区配置', 'Sync workspace'),
            () => void runAction('sync', syncWorkspace, text('已刷新工作区与 MCP/Hooks 路径', 'Synced workspace, MCP & Hooks config')),
            { testId: 'agy-pet-sync-workspace', disabled: Boolean(busyAction) }
          ),
          renderBtn(
            text('复制桥接地址', 'Copy bridge URL'),
            () => void runAction('copy', async () => {
              const target = bridgeUrl || status?.url || '';
              if (!target) throw new Error(text('请先启用伴侣服务再复制地址', 'Enable pet bot first to get bridge URL'));
              if (clipFn) await clipFn(target);
              else if (win?.navigator?.clipboard?.writeText) await win.navigator.clipboard.writeText(target);
              else throw new Error(text('剪贴板不可用', 'Clipboard unavailable'));
            }, text('已复制桥接地址到剪贴板', 'Copied bridge URL to clipboard')),
            { testId: 'agy-pet-copy-url', disabled: !running || Boolean(busyAction) }
          ),
          renderBtn(
            text('测试通知', 'Test notify'),
            () => void runAction('notify', testNotify, text('已推送测试通知', 'Sent test notification')),
            { testId: 'agy-pet-test-notify', disabled: !running || Boolean(busyAction) }
          )
        ),
        feedback && h('div', {
          className: 'pt-muted',
          role: 'status',
          'data-testid': 'agy-pet-bot-feedback',
          style: { fontSize: 12 }
        }, feedback)
      );

      const quietItems = QUIET_TIMES.map(v => [v, v || text('关闭勿扰', 'Off')]);
      const rows = [
        toggle(
          'petBotEnabled',
          text('启用 3D 桌面伴侣 Bot', 'Enable 3D desktop companion bot'),
          text('启动仅监听 127.0.0.1 的本地 HTTP/SSE 桥接服务，为 3D 桌宠与独立单 Bot 对话框提供实时通道。', 'Start loopback-only (127.0.0.1) HTTP/SSE bridge for the 3D pet and standalone chat dialog.')
        ),
        toggle(
          'petVisible',
          text('显示 3D 桌面宠物', 'Show 3D desktop pet'),
          text('隐藏时立即暂停 WebGL 渲染并卸载视图，保证后台 0 GPU 占用，同时独立对话框与通知照常工作。', 'Pauses WebGL rendering and unloads the pet view when hidden for 0 GPU usage while chat & notifications keep working.')
        ),
        h(UP, {
          key: 'petNotifyMode',
          label: text('主动提醒方式', 'Notification mode'),
          description: text('桌面浮卡由独立透明通知窗承接；系统通知使用 OS 原生横幅；关闭则静音。', 'Card uses the bottom-right overlay; System uses native OS notifications; Off mutes alerts.'),
          'data-testid': 'agy-setting-row-petNotifyMode',
          rightElement: h(Select, {
            value: opts.petNotifyMode || 'card',
            onChange: petNotifyMode => { void changeFn({ petNotifyMode }); },
            label: text('主动提醒方式', 'Notification mode'),
            testId: 'agy-pet-notify-mode',
            items: [
              ['card', text('桌面右下角浮卡', 'Bottom-right card')],
              ['system', text('系统原生通知', 'System notification')],
              ['off', text('静音关闭', 'Muted (off)')]
            ]
          })
        }),
        h(UP, {
          key: 'petModel',
          label: text('伴侣默认模型', 'Companion default model'),
          description: text('用于 3D 伴侣独立对话的默认模型偏好（优先推荐轻量快速模型）。', 'Preferred model alias for the dedicated pet conversation (fast lightweight models recommended).'),
          'data-testid': 'agy-setting-row-petModel',
          rightElement: h(Select, {
            value: opts.petModel || 'flash',
            onChange: petModel => { void changeFn({ petModel }); },
            label: text('伴侣默认模型', 'Companion default model'),
            testId: 'agy-pet-model',
            items: [
              ['flash', text('Flash (快速低耗)', 'Flash (fast & light)')],
              ['pro', text('Pro (深度推理)', 'Pro (deep reasoning)')],
              ['auto', text('跟随客户端默认', 'Client default (auto)')]
            ]
          })
        }),
        h(UP, {
          key: 'petMaxProactivePerDay',
          label: text('每日主动提醒上限', 'Max proactive alerts per day'),
          description: text('配合 90 秒事件聚合避免高频打扰；设为 0 则仅响应主动对话。', 'Combined with 90s event batching to prevent alert fatigue; 0 disables proactive alerts.'),
          'data-testid': 'agy-setting-row-petMaxProactivePerDay',
          rightElement: h(Select, {
            value: Number.isInteger(opts.petMaxProactivePerDay) ? opts.petMaxProactivePerDay : 8,
            onChange: v => { void changeFn({ petMaxProactivePerDay: Number(v) }); },
            label: text('每日主动提醒上限', 'Max proactive alerts per day'),
            testId: 'agy-pet-max-proactive',
            items: [0, 3, 5, 8, 15, 30].map(v => [v, v === 0 ? text('0 (仅被动回复)', '0 (passive only)') : text(`${v} 次/天`, `${v} / day`)])
          })
        }),
        h(UP, {
          key: 'petQuietFrom',
          label: text('勿扰开始时间', 'Quiet hours start'),
          description: text('支持跨午夜时段（如 23:00 至 08:00），期间静默不弹窗。', 'Supports overnight spans (e.g. 23:00 to 08:00) with no proactive popups.'),
          'data-testid': 'agy-setting-row-petQuietFrom',
          rightElement: h(Select, {
            value: opts.petQuietFrom ?? '23:00',
            onChange: petQuietFrom => { void changeFn({ petQuietFrom }); },
            label: text('勿扰开始时间', 'Quiet hours start'),
            testId: 'agy-pet-quiet-from',
            items: quietItems
          })
        }),
        h(UP, {
          key: 'petQuietTo',
          label: text('勿扰结束时间', 'Quiet hours end'),
          description: text('到达结束时间后恢复主动监控提醒。', 'Resumes proactive monitoring notifications after this time.'),
          'data-testid': 'agy-setting-row-petQuietTo',
          rightElement: h(Select, {
            value: opts.petQuietTo ?? '08:00',
            onChange: petQuietTo => { void changeFn({ petQuietTo }); },
            label: text('勿扰结束时间', 'Quiet hours end'),
            testId: 'agy-pet-quiet-to',
            items: quietItems
          })
        }),
        toggle(
          'petAllowAllOps',
          text('允许宠物执行跨窗口操作', 'Allow cross-window workspace operations'),
          text('允许伴侣通过 MCP / 对话框在其他本机或 SSH 窗口中新建项目、发起对话、发送指令与停止任务。', 'Allow the companion to create projects, start/send/cancel conversations across local and SSH windows.')
        ),
        h(UP, {
          key: 'petWorkspaceDir',
          label: text('宠物独立工作区目录', 'Pet workspace folder'),
          description: status?.workspaceDir
            ? text(`当前路径：${status.workspaceDir}`, `Current: ${status.workspaceDir}`)
            : text('留空使用默认目录（plugin_data/agy-max/pet-workspace），内含 BOT.md / MEMORY.md / WATCH.md。', 'Leave blank for default (plugin_data/agy-max/pet-workspace) storing BOT.md, MEMORY.md, and WATCH.md.'),
          'data-testid': 'agy-setting-row-petWorkspaceDir',
          rightElement: h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('input', {
              type: 'text',
              value: wsInput,
              placeholder: text('默认目录', 'Default directory'),
              'aria-label': text('宠物独立工作区目录', 'Pet workspace folder'),
              'data-testid': 'agy-pet-workspace-dir-input',
              style: { width: 190, padding: '4px 8px', fontSize: 12 },
              onChange: ev => setWsInput(String(ev?.target?.value ?? ''))
            }),
            renderBtn(
              text('保存', 'Save'),
              () => void runAction('saveWs', () => changeFn({ petWorkspaceDir: wsInput.trim() }), text('已保存工作区路径', 'Saved workspace path')),
              { testId: 'agy-pet-save-workspace', disabled: Boolean(busyAction) }
            )
          )
        })
      ];

      const body = h(R?.Fragment || 'div', null, sshNotice, statusBanner, h(TP, null, ...rows));
      return typeof settingsSection === 'function'
        ? settingsSection(text('3D 桌面伴侣 Bot', '3D Desktop Companion Bot'), body)
        : body;
    }

    function dispose() {
      disposed = true;
      cachedStatus = null;
      destroyOverlay();
    }

    return {
      renderSettingsSection,
      openChat,
      openPetPage,
      togglePetVisibility,
      syncWorkspace,
      revealWorkspace,
      testNotify,
      fetchStatus,
      syncOptions,
      dispose
    };
  };
})();
