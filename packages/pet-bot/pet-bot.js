(() => {
  const MODULE_ID = 'pet-bot';
  const PET_SCALE_MIN = 0.6;
  const PET_SCALE_MAX = 1.4;
  const PET_SCALE_STEP = 0.1;
  const QUIET_TIMES = ['', '21:00', '22:00', '22:30', '23:00', '23:30', '00:00', '06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '10:00'];
  const REPLY_SUGGESTION_RE = /[ \t]*\[next-button:[^\]\r\n]*\]?/gi;

  function normalizePetScale(value, fallback = 1) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.max(PET_SCALE_MIN, Math.min(PET_SCALE_MAX, n)) * 100) / 100;
  }

  function stripReplySuggestions(raw) {
    return String(raw ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(REPLY_SUGGESTION_RE, '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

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
    let chatTitleEl = null;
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
      idle: ['趴着休息', 'Idle'],
      working: ['干活中', 'Working'],
      thinking: ['琢磨中', 'Thinking'],
      waiting: ['等你拍板', 'Waiting'],
      alert: ['有情况！', 'Alert'],
      happy: ['摇尾巴', 'Happy']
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
      chatTitleEl = null;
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

    function resolveCurrentPetScale() {
      const opts = getOptions();
      if (opts.petScale !== undefined) return normalizePetScale(opts.petScale, 1);
      if (overlayState?.pet?.scale !== undefined) return normalizePetScale(overlayState.pet.scale, 1);
      return 1;
    }

    function buildVoxelPuppy(t, mood) {
      const breath = Math.sin(t * 2.3);
      const bounce = mood === 'happy' ? Math.pow(Math.max(0, Math.sin(t * 6.4)), 0.78) * 0.26
        : mood === 'waiting' ? Math.pow(Math.max(0, Math.sin(t * 5.4)), 0.80) * 0.18
        : mood === 'working' ? Math.sin(t * 5.6) * 0.03
        : mood === 'alert' ? Math.abs(Math.sin(t * 9.5)) * 0.075
        : Math.sin(t * 2.3 - 0.35) * 0.03;
      const shakeX = mood === 'alert' ? Math.sin(t * 30) * 0.045 : 0;
      const yaw = mood === 'happy' ? Math.sin(t * 3.2) * 0.32
        : mood === 'thinking' ? -0.14 + Math.sin(t * 1.1) * 0.14
        : mood === 'working' ? Math.sin(t * 2.8) * 0.16
        : Math.sin(t * 0.8) * 0.18;
      const pitch = mood === 'thinking' ? -0.08 : mood === 'working' ? 0.16 : Math.sin(t * 1.4) * 0.04;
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

      const gold = '#eb9e52';
      const goldDeep = '#d98540';
      const cream = '#fcf2e0';
      const pawCol = '#faebd1';
      const earInner = '#f7c2ad';
      const bandana = '#db5457';
      const bellCol = mood === 'idle' ? '#f7cc57' : accent;
      const eyeCol = '#291c1a';
      const noseCol = '#332421';
      const blushCol = '#f5949e';
      const tongueCol = '#f27a8a';

      const bodyY = -0.38 + bounce;
      const headY = 0.24 + bounce + (mood === 'working' ? Math.sin(t * 7.2) * 0.03 : 0);
      const breathW = 1 + breath * 0.025;
      const breathH = 1 - breath * 0.02;

      // Chubby golden Shiba torso + cream belly + cozy red bandana & bell
      addBox(shakeX, bodyY, -0.02, 0.76 * breathW, 0.56 * breathH, 0.64, gold);
      addBox(shakeX, bodyY - 0.02, 0.28, 0.50, 0.42, 0.12, cream);
      addBox(shakeX, bodyY + 0.26, 0.02, 0.74, 0.15, 0.66, bandana);
      addBox(shakeX, bodyY + 0.17, 0.37, 0.14, 0.14, 0.10, bellCol);

      // Seated cream voxel feet
      const footLift = mood === 'happy' ? bounce * 0.22 : 0;
      addBox(shakeX - 0.22, bodyY - 0.30 + footLift, 0.20, 0.22, 0.16, 0.28, pawCol);
      addBox(shakeX + 0.22, bodyY - 0.30 + footLift, 0.20, 0.22, 0.16, 0.28, pawCol);

      // Chibi Shiba head + cream face mask + snout + espresso nose
      const tiltX = mood === 'thinking' ? 0.05 : 0;
      addBox(shakeX + tiltX, headY, 0.02, 1.00, 0.76, 0.84, gold);
      addBox(shakeX + tiltX, headY + 0.40, 0.01, 0.84, 0.09, 0.70, gold);
      addBox(shakeX + tiltX, headY - 0.17, 0.22, 1.02, 0.38, 0.48, cream);
      addBox(shakeX + tiltX, headY - 0.17, 0.48, 0.42, 0.22, 0.22, cream);
      addBox(shakeX + tiltX, headY - 0.12, 0.60, 0.15, 0.09, 0.08, noseCol);

      // Happy / waiting pink wagging tongue
      if (mood === 'happy' || mood === 'waiting') {
        addBox(shakeX + tiltX, headY - 0.26 + Math.sin(t * 13) * 0.016, 0.57, 0.11, 0.09, 0.05, tongueCol);
      }

      // Iconic cream Shiba "豆眉" eyebrow dots
      const browLift = mood === 'alert' ? 0.045 : mood === 'happy' || mood === 'waiting' ? 0.028 : 0;
      addBox(shakeX + tiltX - 0.23, headY + 0.21 + browLift + (mood === 'thinking' ? 0.03 : 0), 0.445, 0.13, 0.08, 0.04, cream);
      addBox(shakeX + tiltX + 0.23, headY + 0.21 + browLift, 0.445, 0.13, 0.08, 0.04, cream);

      // Cheeks
      const blushW = mood === 'happy' || mood === 'waiting' ? 0.17 : 0.14;
      addBox(shakeX + tiltX - 0.38, headY - 0.13, 0.46, blushW, 0.075, 0.04, blushCol);
      addBox(shakeX + tiltX + 0.38, headY - 0.13, 0.46, blushW, 0.075, 0.04, blushCol);

      // Perky Shiba voxel ears (with subtle twitches)
      const rTwitch = mood === 'idle' && (t % 4.4) < 0.22 ? Math.sin(((t % 4.4) / 0.22) * Math.PI) * 0.06 : 0;
      const earBounce = mood === 'waiting' || mood === 'happy' ? Math.sin(t * 9) * 0.05 : 0;
      addPyramid(shakeX + tiltX - 0.32, headY + 0.38 + earBounce, 0.01, 0.19, 0.42, 0.18, goldDeep);
      addPyramid(shakeX + tiltX - 0.32, headY + 0.36 + earBounce, 0.08, 0.10, 0.24, 0.08, earInner);
      addPyramid(shakeX + tiltX + 0.32, headY + 0.38 - earBounce - rTwitch, 0.01, 0.19, 0.42, 0.18, goldDeep);
      addPyramid(shakeX + tiltX + 0.32, headY + 0.36 - earBounce - rTwitch, 0.08, 0.10, 0.24, 0.08, earInner);

      // Expressive eyes (^ ^ squint when happy, blinking otherwise)
      if (mood === 'happy') {
        addBox(shakeX + tiltX - 0.25, headY + 0.04, 0.455, 0.16, 0.05, 0.05, eyeCol);
        addBox(shakeX + tiltX + 0.25, headY + 0.04, 0.455, 0.16, 0.05, 0.05, eyeCol);
      } else {
        const blink = Math.sin(t * 0.9) > 0.96 ? 0.035 : (mood === 'alert' ? 0.19 : 0.16);
        addBox(shakeX + tiltX - 0.25, headY + 0.03, 0.455, 0.15, blink, 0.05, eyeCol);
        addBox(shakeX + tiltX + 0.25, headY + 0.03, 0.455, 0.15, blink, 0.05, eyeCol);
        if (blink > 0.07) {
          addBox(shakeX + tiltX - 0.28, headY + 0.07, 0.485, 0.05, 0.05, 0.02, '#fffdf5');
          addBox(shakeX + tiltX + 0.22, headY + 0.07, 0.485, 0.05, 0.05, 0.02, '#fffdf5');
        }
      }

      // Articulated paws per mood
      const tapL = mood === 'working' ? Math.pow(Math.max(0, Math.sin(t * 11.5)), 2.2) * 0.11 : 0;
      const tapR = mood === 'working' ? Math.pow(Math.max(0, Math.sin(t * 11.5 + Math.PI)), 2.2) * 0.11 : 0;
      const pawLY = mood === 'happy' ? bodyY + 0.18 + Math.max(0, Math.sin(t * 6.4)) * 0.10
        : mood === 'alert' ? bodyY + 0.14
        : mood === 'working' ? bodyY - 0.02 - tapL
        : bodyY - 0.05;
      const pawRY = mood === 'happy' ? bodyY + 0.18 + Math.max(0, Math.sin(t * 6.4 + Math.PI)) * 0.10
        : mood === 'waiting' ? bodyY + 0.24 + Math.sin(t * 11.2) * 0.08
        : mood === 'thinking' ? bodyY + 0.20 + Math.sin(t * 3.8) * 0.03
        : mood === 'alert' ? bodyY + 0.14
        : mood === 'working' ? bodyY - 0.02 - tapR
        : bodyY - 0.05;
      const pawZ = mood === 'working' ? 0.44 : 0.22;
      addBox(shakeX - 0.44, pawLY, pawZ, 0.20, 0.28, 0.20, pawCol);
      addBox(shakeX + (mood === 'thinking' ? 0.26 : 0.44), pawRY, mood === 'thinking' ? 0.44 : pawZ, 0.20, 0.28, 0.20, pawCol);

      // Curled fluffy wagging Shiba tail (gold base + deep gold mid + cream tip)
      const tailSpeed = mood === 'happy' ? 11.5 : mood === 'waiting' ? 7.8 : mood === 'working' ? 5.4 : 2.6;
      const tailSwing = Math.sin(t * tailSpeed) * (mood === 'happy' ? 0.34 : 0.22);
      const tailLag = Math.sin(t * tailSpeed - 0.6) * (mood === 'happy' ? 0.40 : 0.26);
      addBox(shakeX + tailSwing, bodyY + 0.06, -0.46, 0.30, 0.30, 0.36, gold);
      addBox(shakeX + tailLag, bodyY + 0.24, -0.60, 0.24, 0.24, 0.24, cream);

      // Orbiting status voxel charm
      const orbitA = t * (mood === 'thinking' ? 2.8 : 1.5);
      addBox(shakeX + Math.cos(orbitA) * 0.80, headY + 0.56 + Math.sin(t * 2.5) * 0.05, Math.sin(orbitA) * 0.36, 0.13, 0.13, 0.13, accent);
      if (mood === 'thinking' || mood === 'working') {
        addBox(shakeX + Math.cos(orbitA + 2.1) * 0.80, headY + 0.48 + Math.cos(t * 2.8) * 0.05, Math.sin(orbitA + 2.1) * 0.36, 0.10, 0.10, 0.10, '#38bdf8');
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
          const { tris, yaw, pitch, accent } = buildVoxelPuppy(t, mood);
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
      const petName = String(pet.name || '旺财').trim() || '旺财';
      const visible = opts.petVisible !== false && pet.visible !== false;
      const shellConnected = Boolean(pet.shellConnected || cachedStatus?.shellConnected);
      if (shellConnected) {
        destroyOverlay();
        return;
      }
      if (petWrap) petWrap.style.display = visible ? 'flex' : 'none';
      if (petCanvas) {
        const scale = resolveCurrentPetScale();
        petCanvas.style.width = `${Math.round(132 * scale)}px`;
        petCanvas.style.height = `${Math.round(148 * scale)}px`;
      }
      if (restorePillEl) {
        restorePillEl.style.display = visible ? 'none' : 'flex';
        restorePillEl.textContent = uiText(`🐾 ${petName}对话`, `🐾 ${petName} Chat`);
      }
      if (chatTitleEl) chatTitleEl.textContent = uiText(`🐾 ${petName}`, `🐾 ${petName}`);
      if (chatInputEl) chatInputEl.placeholder = uiText(`跟${petName}说点什么，Enter 发送…`, `Chat with ${petName}, Enter to send…`);
      if (petBubbleEl) {
        const bText = stripReplySuggestions(pet.bubble || '');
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
            empty.textContent = uiText(`汪！我是${petName}，蹲在桌面帮你盯着各个窗口呢~ 有啥事直接跟我说，巡检窗口、建项目、发指令都包在我身上。`, `Woof! I'm ${petName}. Chat with me here, or ask me to check windows and run tasks.`);
            chatMsgsEl.appendChild(empty);
          } else {
            for (const m of msgs) {
              const displayText = m.role === 'user' ? String(m.text || '') : stripReplySuggestions(m.text || '');
              if (!displayText) continue;
              const row = doc.createElement('div');
              row.className = m.role === 'user' ? 'agy-pet-msg agy-pet-msg-user' : 'agy-pet-msg agy-pet-msg-bot';
              row.textContent = displayText;
              chatMsgsEl.appendChild(row);
            }
          }
          if (pet.busy) {
            const typing = doc.createElement('div');
            typing.className = 'agy-pet-msg agy-pet-msg-bot agy-pet-typing';
            typing.textContent = uiText(`${petName}正在琢磨回复…`, `${petName} is thinking…`);
            chatMsgsEl.appendChild(typing);
          }
          chatMsgsEl.scrollTop = chatMsgsEl.scrollHeight;
        }
      }

      if (chatWinDrawerEl) {
        chatWinDrawerEl.style.display = winDrawerOpen ? 'flex' : 'none';
        if (winDrawerOpen) {
          chatWinDrawerEl.replaceChildren();
          const wins = Array.isArray(overlayState?.windows)
            ? overlayState.windows.filter(w => w && w.open !== false && w.connected !== false)
            : [];
          if (!wins.length) {
            const d = doc.createElement('div');
            d.className = 'agy-pet-empty';
            d.textContent = uiText('暂无已连接窗口', 'No connected windows');
            chatWinDrawerEl.appendChild(d);
          } else {
            for (const w of wins.slice(0, 8)) {
              const item = doc.createElement('div');
              item.className = 'agy-pet-win-row';
              const info = doc.createElement('span');
              const label = w.host || uiText('本机', 'Local');
              const runCount = Number(w.counts?.running) || 0;
              const waitCount = Number(w.counts?.waiting) || 0;
              info.textContent = `${label} (${runCount}运行/${waitCount}等待)`;
              const btn = doc.createElement('button');
              btn.type = 'button';
              btn.className = 'agy-pet-mini-btn';
              btn.textContent = uiText('切窗', 'Focus');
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
            title.textContent = String(n.title || petName);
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
          const scale = resolveCurrentPetScale();
          dragPos = {
            right: Math.max(8, Math.min((win.innerWidth || 1200) - Math.round(132 * scale) - 8, origRight - dx)),
            bottom: Math.max(8, Math.min((win.innerHeight || 800) - Math.round(148 * scale) - 12, origBottom - dy))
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
        restorePillEl.textContent = uiText('🐾 旺财对话', '🐾 Wangcai Chat');
        restorePillEl.style.display = 'none';
        restorePillEl.onclick = () => { chatOpen = !chatOpen; syncOverlayViews(); };

        chatPanelEl = doc.createElement('div');
        chatPanelEl.className = 'agy-pet-chat';
        chatPanelEl.style.display = 'none';
        const head = doc.createElement('div');
        head.className = 'agy-pet-chat-head';
        const left = doc.createElement('div');
        left.style.cssText = 'display:flex;align-items:center;gap:6px';
        chatTitleEl = doc.createElement('strong');
        chatTitleEl.style.fontSize = '13px';
        chatTitleEl.textContent = uiText('🐾 旺财', '🐾 Wangcai');
        chatMoodEl = doc.createElement('span');
        chatMoodEl.className = 'agy-pet-mood';
        left.append(chatTitleEl, chatMoodEl);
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
        chatInputEl.placeholder = uiText('跟旺财说点什么，Enter 发送…', 'Chat with Wangcai, Enter to send…');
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

    async function setNativeNotify(enabled) {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.setNativeNotify', { enabled: Boolean(enabled) });
      if (res && typeof res === 'object' && typeof res.nativeAgentNotifyEnabled === 'boolean') {
        cachedStatus = {
          ...(cachedStatus || {}),
          nativeAgentNotifyEnabled: res.nativeAgentNotifyEnabled,
          nativeAgentNotifyAvailable: res.nativeAgentNotifyAvailable !== false
        };
      }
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
      const { R, h, t = s => s, text = uiText, settingsSection, Select, UP, TP, Uy, XP } = api;
      const opts = api.options || getOptions();
      const clipFn = typeof api.writeClipboardText === 'function' ? api.writeClipboardText : writeClip;
      const getCapabilities = typeof api.capabilities === 'function'
        ? api.capabilities
        : (typeof env.adapter?.capabilities === 'function' ? () => env.adapter.capabilities() : null);
      const useState = R?.useState;
      const useEffect = R?.useEffect;

      const [status, setStatus] = useState ? useState(() => cachedStatus) : [cachedStatus, () => {}];
      const [busyAction, setBusyAction] = useState ? useState('') : ['', () => {}];
      const [feedback, setFeedback] = useState ? useState('') : ['', () => {}];
      const [wsInput, setWsInput] = useState ? useState(() => String(opts.petWorkspaceDir || '')) : [String(opts.petWorkspaceDir || ''), () => {}];
      const [modelInput, setModelInput] = useState ? useState(() => String(opts.petModel || 'flash')) : [String(opts.petModel || 'flash'), () => {}];
      const [scaleInput, setScaleInput] = useState ? useState(() => normalizePetScale(opts.petScale, 1)) : [normalizePetScale(opts.petScale, 1), () => {}];
      const initialActiveNotifyMode = opts.petNotifyMode && opts.petNotifyMode !== 'off' ? opts.petNotifyMode : 'card';
      const [lastNotifyMode, setLastNotifyMode] = useState ? useState(() => initialActiveNotifyMode) : [initialActiveNotifyMode, () => {}];

      if (useEffect) {
        useEffect(() => {
          setWsInput(String(opts.petWorkspaceDir || ''));
        }, [opts.petWorkspaceDir]);
        useEffect(() => {
          setModelInput(String(opts.petModel || 'flash'));
        }, [opts.petModel]);
        useEffect(() => {
          setScaleInput(normalizePetScale(opts.petScale, 1));
        }, [opts.petScale]);
        useEffect(() => {
          if (opts.petNotifyMode && opts.petNotifyMode !== 'off') {
            setLastNotifyMode(opts.petNotifyMode);
          }
        }, [opts.petNotifyMode]);
        useEffect(() => {
          let cancelled = false;
          void fetchStatus().then(res => {
            if (!cancelled && res) setStatus(res);
          }).catch(() => {});
          return () => { cancelled = true; };
        }, [opts.petBotEnabled, opts.petVisible, opts.petScale, opts.petNotifyMode, opts.petModel, opts.petWorkspaceDir]);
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

      const renderSwitch = (key, label, description, checked, onToggle, { disabled = false } = {}) => h(UP, {
        key,
        label: t(label),
        description,
        descriptionId: description ? `agy-setting-description-${key}` : undefined,
        'data-testid': `agy-setting-row-${key}`,
        rightElement: XP
          ? h(XP, {
              checked: Boolean(checked),
              disabled: Boolean(disabled),
              onCheckedChange: val => { void onToggle(Boolean(val)); },
              'aria-label': t(label),
              'aria-describedby': description ? `agy-setting-description-${key}` : undefined,
              'data-testid': `agy-setting-${key}`
            })
          : h('input', {
              type: 'checkbox',
              checked: Boolean(checked),
              disabled: Boolean(disabled),
              onChange: ev => { void onToggle(Boolean(ev?.target?.checked)); },
              'aria-label': t(label),
              'data-testid': `agy-setting-${key}`
            })
      });

      const toggle = api.toggle || ((key, label, description) => renderSwitch(
        key,
        label,
        description,
        Boolean(opts[key]),
        val => changeFn({ [key]: val })
      ));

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
      const petNotifyEnabled = (opts.petNotifyMode || 'card') !== 'off';
      const nativeNotifyAvailable = status ? status.nativeAgentNotifyAvailable !== false : true;
      const nativeNotifyEnabled = typeof status?.nativeAgentNotifyEnabled === 'boolean' ? status.nativeAgentNotifyEnabled : true;
      const bothNotifyOn = Boolean(opts.petBotEnabled && petNotifyEnabled && nativeNotifyEnabled);
      const currentPetModel = String(opts.petModel || 'flash').trim() || 'flash';
      const modelOptions = (() => {
        const items = [
          ['auto', text('跟随客户端默认 (auto)', 'Client default (auto)')],
          ['flash_lite', text('Flash Lite (极速低耗)', 'Flash Lite (fastest)')],
          ['flash', text('Flash (快速低耗，推荐)', 'Flash (fast & light)')],
          ['pro', text('Pro (深度推理)', 'Pro (deep reasoning)')]
        ];
        const seen = new Set(items.map(([k]) => k.toLowerCase()));
        const rawCatalog = [
          ...(Array.isArray(getCapabilities?.()?.models) ? getCapabilities().models : []),
          ...(Array.isArray(status?.models) ? status.models : [])
        ];
        for (const entry of rawCatalog) {
          if (!entry) continue;
          const id = typeof entry === 'string'
            ? entry.trim()
            : String(entry.modelId || entry.id || entry.label || '').trim();
          const label = typeof entry === 'string'
            ? entry.trim()
            : String(entry.label || entry.displayName || entry.modelId || entry.id || '').trim();
          if (!id) continue;
          const key = id.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          items.push([id, label || id]);
        }
        if (!seen.has(currentPetModel.toLowerCase())) {
          items.push([currentPetModel, `${currentPetModel} (${text('自定义', 'Custom')})`]);
        }
        return items;
      })();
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
          key: 'petScale',
          label: text('3D 宠物大小', '3D pet size'),
          description: text('调节桌面像素小狗的显示比例（60% 至 140%），也可在桌宠右键菜单中随时缩放。', 'Adjust desktop puppy scale (60% to 140%), also adjustable from the pet context menu.'),
          'data-testid': 'agy-setting-row-petScale',
          rightElement: h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            renderBtn(
              '-',
              () => {
                const next = normalizePetScale(scaleInput - PET_SCALE_STEP, 1);
                setScaleInput(next);
                void changeFn({ petScale: next });
              },
              { testId: 'agy-pet-scale-down', disabled: scaleInput <= PET_SCALE_MIN + 0.001 }
            ),
            h('input', {
              type: 'range',
              min: PET_SCALE_MIN,
              max: PET_SCALE_MAX,
              step: 0.05,
              value: scaleInput,
              'aria-label': text('3D 宠物大小', '3D pet size'),
              'data-testid': 'agy-pet-scale-slider',
              style: { width: 112, cursor: 'pointer' },
              onChange: ev => {
                const next = normalizePetScale(ev?.target?.value, 1);
                setScaleInput(next);
                void changeFn({ petScale: next });
              }
            }),
            renderBtn(
              '+',
              () => {
                const next = normalizePetScale(scaleInput + PET_SCALE_STEP, 1);
                setScaleInput(next);
                void changeFn({ petScale: next });
              },
              { testId: 'agy-pet-scale-up', disabled: scaleInput >= PET_SCALE_MAX - 0.001 }
            ),
            renderBtn(
              `${Math.round(scaleInput * 100)}%`,
              () => {
                setScaleInput(1);
                void changeFn({ petScale: 1 });
              },
              { testId: 'agy-pet-scale-value' }
            )
          )
        }),
        renderSwitch(
          'petNotifyEnabled',
          text('启用宠物提醒', 'Enable pet notifications'),
          bothNotifyOn
            ? text('开启后，3D 宠物会在任务等待确认、出错或完成时主动推送提醒；当前与 Antigravity 原生通知同时开启，可能重复弹窗，可关闭下方原生通知。', 'Show pet alerts for waiting, failed, or completed tasks. Both pet and native Antigravity notifications are enabled; turn off native alerts below to avoid duplicate popups.')
            : text('开启后，3D 宠物会在任务等待确认、出错或完成时主动推送提醒；关闭即静音，与托盘及对话框通知开关实时同步。', 'Show pet alerts for waiting, failed, or completed tasks; turning off mutes alerts in sync with tray and chat controls.'),
          petNotifyEnabled,
          next => {
            if (next) {
              const targetMode = lastNotifyMode && lastNotifyMode !== 'off' ? lastNotifyMode : 'card';
              return changeFn({ petNotifyMode: targetMode });
            }
            if (opts.petNotifyMode && opts.petNotifyMode !== 'off') setLastNotifyMode(opts.petNotifyMode);
            return changeFn({ petNotifyMode: 'off' });
          }
        ),
        petNotifyEnabled && h(UP, {
          key: 'petNotifyMode',
          label: text('宠物提醒方式', 'Pet notification style'),
          description: text('桌面浮卡由独立透明通知窗承接；系统通知使用 OS 原生横幅。', 'Card uses the bottom-right overlay; System uses native OS notifications.'),
          'data-testid': 'agy-setting-row-petNotifyMode',
          rightElement: h(Select, {
            value: opts.petNotifyMode === 'system' ? 'system' : 'card',
            onChange: petNotifyMode => {
              if (petNotifyMode && petNotifyMode !== 'off') setLastNotifyMode(petNotifyMode);
              void changeFn({ petNotifyMode });
            },
            label: text('宠物提醒方式', 'Pet notification style'),
            testId: 'agy-pet-notify-mode',
            items: [
              ['card', text('桌面右下角浮卡', 'Bottom-right card')],
              ['system', text('系统原生通知', 'System notification')]
            ]
          })
        }),
        renderSwitch(
          'nativeAgentNotifyEnabled',
          text('Antigravity 原生智能体通知', 'Antigravity native agent notifications'),
          !nativeNotifyAvailable
            ? text('当前环境未检测到 ~/.gemini/config/config.json，无法直接切换。', '~/.gemini/config/config.json is unavailable in this environment.')
            : text('同步读写 ~/.gemini/config/config.json 中的 userSettings.enableNotificationsForSpecialEvents；开启宠物提醒时建议关闭此项，避免屏幕右下角重复弹窗。', 'Syncs userSettings.enableNotificationsForSpecialEvents in ~/.gemini/config/config.json; disable when using pet notifications to avoid duplicate popups.'),
          nativeNotifyEnabled,
          next => runAction(
            'nativeNotify',
            () => setNativeNotify(next),
            next
              ? text('已开启 Antigravity 原生智能体通知', 'Enabled Antigravity native agent notifications')
              : text('已关闭 Antigravity 原生智能体通知', 'Disabled Antigravity native agent notifications')
          ),
          { disabled: !nativeNotifyAvailable || Boolean(busyAction) }
        ),
        h(UP, {
          key: 'petModel',
          label: text('伴侣对话模型', 'Companion chat model'),
          description: text('从 Antigravity 可用模型列表中选择，或输入自定义模型 ID；切换后下一条宠物对话自动生效。', 'Pick from Antigravity models or enter a custom model ID; takes effect on the next pet message.'),
          'data-testid': 'agy-setting-row-petModel',
          rightElement: h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 } },
            h(Select, {
              value: currentPetModel,
              onChange: petModel => {
                const next = String(petModel || 'flash').trim() || 'flash';
                setModelInput(next);
                void runAction('saveModel', () => changeFn({ petModel: next }), text(`已切换伴侣模型：${next}`, `Switched companion model: ${next}`));
              },
              label: text('伴侣对话模型', 'Companion chat model'),
              testId: 'agy-pet-model',
              items: modelOptions
            }),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('input', {
                type: 'text',
                value: modelInput,
                placeholder: text('自定义模型 ID，如 gemini-2.5-flash', 'Custom model ID'),
                'aria-label': text('自定义伴侣模型 ID', 'Custom companion model ID'),
                'data-testid': 'agy-pet-model-input',
                style: { width: 190, padding: '4px 8px', fontSize: 12 },
                onChange: ev => setModelInput(String(ev?.target?.value ?? ''))
              }),
              renderBtn(
                text('应用', 'Apply'),
                () => {
                  const next = String(modelInput || '').trim() || 'flash';
                  void runAction('saveModel', () => changeFn({ petModel: next }), text(`已切换伴侣模型：${next}`, `Switched companion model: ${next}`));
                },
                { testId: 'agy-pet-save-model', disabled: Boolean(busyAction) }
              )
            )
          )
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
            : text('留空使用默认目录（plugin_data/agy-max/pet-workspace），内含 BOT.md / SOUL.md / STYLE.md / SELF.md / MEMORY.md / WATCH.md。', 'Leave blank for default (plugin_data/agy-max/pet-workspace) storing BOT.md, SOUL.md, STYLE.md, SELF.md, MEMORY.md, and WATCH.md.'),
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

      const body = h(R?.Fragment || 'div', null, sshNotice, statusBanner, h(TP, null, ...rows.filter(Boolean)));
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
      setNativeNotify,
      fetchStatus,
      syncOptions,
      dispose
    };
  };
})();
