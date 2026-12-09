(() => {
  const DEFAULT_OPTS = {
    enabled: true,
    themePalette: 'native',
    wallpaperOpacity: 78,
    wallpaperBlur: 0,
    wallpaperSwatch: 0,
    wallpaperFit: 'auto',
    wallpaperPosY: 50,
    lightThemePreset: 'crystal',
    accentTone: 'follow',
    cornerStyle: 'balanced',
    codeFont: 'default',
    codeLigatures: false,
    fontSmoothing: true,
    ambientIntensity: 70,
    sidebarCompact: false,
    sidebarNavFold: false,
    sidebarTitleMarquee: false,
    composerRestyle: false,
    placeholderStyle: 'native',
    logoInk: 'accent',
    userBubbleTint: false,
    compact: true,
    motionLevel: 'off',
    targetFps: 120,
    contextStyle: 'ring',
    smoothCaret: false,
    scrollBottomMotion: 'native',
    streamInk: false,
    convAura: false,
    prismRim: false,
    composerBeamGlow: false,
    homeRipple: false,
    mascotMode: 'off',
    language: 'zh-CN'
  };

  const DUAL_PALETTES = {
    aurora: {
      '--background': ['#F2FAF8', '#080D14'],
      '--sidebar': ['#E6F3F0', '#05080D'],
      '--card': ['#FFFFFF', '#0F1722'],
      '--popover': ['#FFFFFF', '#121C2A'],
      '--popover-foreground': ['#0B2220', '#E6F4F1'],
      '--border': ['#CBE0DC', '#1C2B3B'],
      '--foreground': ['#0B2220', '#E6F4F1'],
      '--primary': ['#0D9488', '#2DD4BF'],
      '--secondary': ['#DDF0EC', '#162231'],
      '--secondary-foreground': ['#1E403C', '#B9D8D2'],
      '--muted': ['#E8F5F2', '#111B27'],
      '--muted-foreground': ['#4D6F6A', '#7DA09B'],
      '--primary-foreground': ['#FFFFFF', '#041311']
    },
    vesper: {
      '--background': ['#FAF8F5', '#101010'],
      '--sidebar': ['#F2EFE9', '#0A0A0A'],
      '--card': ['#FFFFFF', '#171717'],
      '--popover': ['#FFFFFF', '#1C1C1C'],
      '--popover-foreground': ['#181614', '#F5F5F4'],
      '--border': ['#E5DEC9', '#282624'],
      '--foreground': ['#181614', '#F5F5F4'],
      '--primary': ['#A16207', '#EEB678'],
      '--secondary': ['#EDE8DF', '#22201E'],
      '--secondary-foreground': ['#3A352E', '#D6D3CE'],
      '--muted': ['#F3EFE8', '#191817'],
      '--muted-foreground': ['#6E665B', '#8C877E'],
      '--primary-foreground': ['#FFFFFF', '#120E0A']
    },
    kanagawa: {
      '--background': ['#F4EFE1', '#1F1F28'],
      '--sidebar': ['#EAE3D2', '#16161D'],
      '--card': ['#FAF7EE', '#2A2A37'],
      '--popover': ['#FAF7EE', '#2A2A37'],
      '--popover-foreground': ['#22262D', '#DCD7BA'],
      '--border': ['#D7CEB8', '#363646'],
      '--foreground': ['#22262D', '#DCD7BA'],
      '--primary': ['#2D4F67', '#7E9CD8'],
      '--secondary': ['#E4DCC8', '#2D4F67'],
      '--secondary-foreground': ['#393E46', '#C8C093'],
      '--muted': ['#ECE5D5', '#252530'],
      '--muted-foreground': ['#6A665A', '#938AA9'],
      '--primary-foreground': ['#FAF7EE', '#16161D']
    },
    everforest: {
      '--background': ['#F5F1E6', '#272E33'],
      '--sidebar': ['#EAE4D3', '#1E2326'],
      '--card': ['#FCF9F2', '#2E383C'],
      '--popover': ['#FCF9F2', '#374145'],
      '--popover-foreground': ['#4C565C', '#D3C6AA'],
      '--border': ['#D8D1C0', '#414B50'],
      '--foreground': ['#434D52', '#D3C6AA'],
      '--primary': ['#5A8233', '#A7C080'],
      '--secondary': ['#E6DFCD', '#374145'],
      '--secondary-foreground': ['#4C565C', '#C5B99F'],
      '--muted': ['#EDE7D7', '#2E383C'],
      '--muted-foreground': ['#707B75', '#859289'],
      '--primary-foreground': ['#FFFFFF', '#1E2326']
    }
  };

  const THEME_ATMOSPHERES = {
    aurora: ['#6366F1', '#818CF8'],
    vesper: ['#D97706', '#6EE7B7'],
    kanagawa: ['#C84053', '#E46876'],
    everforest: ['#DFA000', '#7FBBB3']
  };

  const DEFAULT_WALLPAPER_SWATCHES = [
    { label: '月光冰银', primary: '#96BCD8', lightPrimary: '#1D4ED8', aura2: '#E6B580', lightAura2: '#D97706' },
    { label: '散景流金', primary: '#E8B77D', lightPrimary: '#B45309', aura2: '#8EB4D0', lightAura2: '#0284C7' },
    { label: '深海雾蓝', primary: '#6BA3CC', lightPrimary: '#0369A1', aura2: '#C8A882', lightAura2: '#92400E' }
  ];

  let liveWallpaperState = { hasWallpaper: false, dataUrl: '', name: '', tone: '', portrait: null, swatches: [], updatedAt: 0 };
  const wallpaperListeners = new Set();
  function notifyWallpaperListeners() {
    for (const fn of [...wallpaperListeners]) {
      try { fn(liveWallpaperState); } catch {}
    }
  }
  function setLiveWallpaper(next) {
    const clean = next && typeof next === 'object' && typeof next.dataUrl === 'string' && next.dataUrl
      ? {
          hasWallpaper: true,
          dataUrl: next.dataUrl,
          name: typeof next.name === 'string' ? next.name : '',
          tone: next.tone === 'light' ? 'light' : (next.tone === 'dark' ? 'dark' : ''),
          portrait: typeof next.portrait === 'boolean' ? next.portrait : null,
          swatches: Array.isArray(next.swatches) ? next.swatches : [],
          updatedAt: Number(next.updatedAt) || Date.now()
        }
      : { hasWallpaper: false, dataUrl: '', name: '', tone: '', portrait: null, swatches: [], updatedAt: 0 };
    liveWallpaperState = clean;
    notifyWallpaperListeners();
    return clean;
  }

  function resolveWallpaperIsDark(hostIsDark) {
    if (!liveWallpaperState.hasWallpaper || !liveWallpaperState.dataUrl) return hostIsDark;
    if (liveWallpaperState.tone === 'light') return false;
    if (liveWallpaperState.tone === 'dark') return true;
    return true;
  }

  function resolveCustomSwatch(opts) {
    const list = liveWallpaperState.swatches?.length ? liveWallpaperState.swatches : DEFAULT_WALLPAPER_SWATCHES;
    const idx = Math.min(list.length - 1, Math.max(0, Number(opts?.wallpaperSwatch) || 0));
    return list[idx] || DEFAULT_WALLPAPER_SWATCHES[0];
  }

  function buildCustomDualPalette(opts, hasImage) {
    const sw = resolveCustomSwatch(opts);
    const pLight = sw.lightPrimary || '#1D4ED8';
    const pDark = sw.primary || '#96BCD8';
    if (hasImage) {
      return {
        '--background': ['rgba(244,248,252,0.34)', 'rgba(10,15,22,0.30)'],
        '--content': ['transparent', 'transparent'],
        '--sidebar': ['rgba(235,242,250,0.62)', 'rgba(8,12,18,0.58)'],
        '--card': ['rgba(255,255,255,0.72)', 'rgba(15,22,32,0.68)'],
        '--card-border': ['rgba(15,23,42,0.13)', 'rgba(205,224,240,0.16)'],
        '--popover': ['rgba(255,255,255,0.95)', 'rgba(18,26,37,0.94)'],
        '--popover-foreground': ['#0F172A', '#EFF5FA'],
        '--border': ['rgba(15,23,42,0.13)', 'rgba(205,224,240,0.16)'],
        '--foreground': ['#0F172A', '#EFF5FA'],
        '--code-foreground': ['#0F172A', '#EFF5FA'],
        '--placeholder': ['#64748B', '#94A6B8'],
        '--primary': [pLight, pDark],
        '--secondary': ['rgba(222,232,242,0.68)', 'rgba(28,39,54,0.64)'],
        '--secondary-foreground': ['#1E293B', '#D0DCE8'],
        '--muted': ['rgba(234,241,248,0.62)', 'rgba(19,28,39,0.58)'],
        '--muted-foreground': ['#475569', '#9BB0C4'],
        '--primary-foreground': ['#FFFFFF', '#081018']
      };
    }
    return {
      '--background': ['#F3F7FB', '#0C1219'],
      '--sidebar': ['#E7EEF6', '#080C12'],
      '--card': ['#FFFFFF', '#131C26'],
      '--popover': ['#FFFFFF', '#16202C'],
      '--popover-foreground': ['#0F172A', '#EFF5FA'],
      '--border': ['#D2DFEC', '#1F2D3D'],
      '--foreground': ['#0F172A', '#EFF5FA'],
      '--primary': [pLight, pDark],
      '--secondary': ['#E2EBF3', '#1B2634'],
      '--secondary-foreground': ['#1E293B', '#C6D4E1'],
      '--muted': ['#EBF1F7', '#141D28'],
      '--muted-foreground': ['#475569', '#8D9FB0'],
      '--primary-foreground': ['#FFFFFF', '#081018']
    };
  }

  const ACCENT_TONES = {
    cobalt: { dark: '#669DF6', light: '#2563EB' },
    iris: { dark: '#A58AF8', light: '#7C3AED' },
    amber: { dark: '#F2B84B', light: '#D97706' },
    mono: { dark: '#D4D7E0', light: '#334155' }
  };

  const CODE_FONTS = {
    jetbrains: '"JetBrains Mono", ui-monospace, monospace',
    sfmono: '"SF Mono", Consolas, ui-monospace, monospace',
    fira: '"Fira Code", ui-monospace, monospace'
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VIAL_NODE_MIN = 16;
  const VIAL_NODE_MAX = 24;
  const RIPPLE_CHARS = ['.', ':', '+', '*', 'o', '#'];

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
  const asElement = node => (node && node.nodeType === 3 ? node.parentElement : node);
  const setInlineStyle = (el, prop, val) => {
    if (!el?.style) return;
    if (typeof el.style.setProperty === 'function') {
      if (val == null || val === '') el.style.removeProperty?.(prop);
      else el.style.setProperty(prop, String(val));
    } else {
      el.style[prop] = val == null ? '' : String(val);
    }
  };

  const formatTokens = n => {
    if (n == null || !Number.isFinite(Number(n))) return '-';
    const v = Number(n);
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
    return String(Math.round(v));
  };

  function hasClass(el, className) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === 'function') {
      return el.classList.contains(className);
    }
    const raw = typeof el.className === 'string' ? el.className : '';
    return raw.split(/\s+/).includes(className);
  }

  function matchesAnyClass(el, classes) {
    if (!el) return false;
    for (let i = 0; i < classes.length; i++) {
      if (hasClass(el, classes[i])) return true;
    }
    return false;
  }

  function detectDarkMode(doc) {
    if (!doc) return true;
    const html = doc.documentElement;
    const body = doc.body;
    if (hasClass(html, 'dark')) return true;
    const bodyLight = Boolean(
      (body && typeof body.matches === 'function' && body.matches('.light,.theme-light,.light-theme'))
      || matchesAnyClass(body, ['light', 'theme-light', 'light-theme'])
    );
    const htmlLight = matchesAnyClass(html, ['light', 'theme-light', 'light-theme']);
    if (bodyLight || htmlLight) return false;
    return true;
  }

  function resolvePaletteKey(opts) {
    if (!opts || opts.enabled === false) return 'native';
    if (opts.themePalette === 'custom') return 'custom';
    if (Object.hasOwn(DUAL_PALETTES, opts.themePalette)) return opts.themePalette;
    return 'native';
  }

  function resolveDualForPalette(paletteKey, opts) {
    if (paletteKey === 'custom') return buildCustomDualPalette(opts, Boolean(liveWallpaperState.dataUrl));
    return DUAL_PALETTES[paletteKey] || null;
  }

  function resolveAuraPair(paletteKey, opts) {
    if (paletteKey === 'custom') {
      const sw = resolveCustomSwatch(opts);
      return [sw.lightAura2 || '#D97706', sw.aura2 || '#E6B580'];
    }
    return THEME_ATMOSPHERES[paletteKey] || ['#6366F1', '#818CF8'];
  }

  function computeThemeVars(opts, hostIsDark) {
    const paletteKey = resolvePaletteKey(opts);
    if (paletteKey === 'native') return {};
    const hasWp = paletteKey === 'custom' && Boolean(liveWallpaperState.dataUrl);
    const isDark = hasWp ? resolveWallpaperIsDark(hostIsDark) : hostIsDark;
    const dual = resolveDualForPalette(paletteKey, opts);
    if (!dual) return {};
    const vars = Object.fromEntries(
      Object.entries(dual).map(([k, pair]) => [k, Array.isArray(pair) ? pair[isDark ? 1 : 0] : pair])
    );
    const auraPair = resolveAuraPair(paletteKey, opts);
    vars['--agy-aura-2'] = auraPair[isDark ? 1 : 0];
    const tone = ACCENT_TONES[opts.accentTone];
    if (tone) {
      const accent = isDark ? tone.dark : tone.light;
      vars['--primary'] = accent;
      vars['--agy-accent'] = accent;
      if (opts.accentTone === 'mono' && isDark) {
        vars['--primary-foreground'] = '#0E0E11';
      }
    } else {
      vars['--agy-accent'] = vars['--primary'];
    }
    return vars;
  }

  function computeLightDarkCssDecls(paletteKey, opts, isDark) {
    const hasWp = paletteKey === 'custom' && Boolean(liveWallpaperState.dataUrl);
    if (hasWp) {
      const vars = computeThemeVars(opts, isDark);
      const decls = [`color-scheme:${isDark ? 'dark' : 'light'}`];
      for (const [k, v] of Object.entries(vars)) decls.push(`${k}:${v}`);
      return decls.join(';');
    }
    const dual = resolveDualForPalette(paletteKey, opts);
    if (!dual) return '';
    const decls = [`color-scheme:light dark`];
    for (const [k, pair] of Object.entries(dual)) {
      if (k === '--primary' && ACCENT_TONES[opts.accentTone]) continue;
      decls.push(`${k}:${Array.isArray(pair) ? `light-dark(${pair[0]},${pair[1]})` : pair}`);
    }
    const auraPair = resolveAuraPair(paletteKey, opts);
    decls.push(`--agy-aura-2:light-dark(${auraPair[0]},${auraPair[1]})`);
    const tone = ACCENT_TONES[opts.accentTone];
    if (tone) {
      const ld = `light-dark(${tone.light},${tone.dark})`;
      decls.push(`--primary:${ld}`, `--agy-accent:${ld}`);
    } else {
      const p = dual['--primary'];
      decls.push(`--agy-accent:${Array.isArray(p) ? `light-dark(${p[0]},${p[1]})` : p}`);
    }
    return decls.join(';');
  }

  function createSvgEl(doc, tag, attrs = {}) {
    const el = typeof doc.createElementNS === 'function'
      ? doc.createElementNS(SVG_NS, tag)
      : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v != null && typeof el.setAttribute === 'function') {
        el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function createVialPhysics(init = {}) {
    const rawFill = Number.isFinite(init.fill) ? init.fill : 0.5;
    const initialFill = clamp(rawFill > 1 ? rawFill / 100 : rawFill, 0, 1);
    const nodeCount = clamp(Math.round(Number(init.nodeCount) || 20), VIAL_NODE_MIN, VIAL_NODE_MAX);
    const heights = new Float64Array(nodeCount);
    const velocities = new Float64Array(nodeCount);
    const nextHeights = new Float64Array(nodeCount);

    let fill = initialFill;
    let targetFill = initialFill;
    let tilt = 0;
    let tiltVelocity = 0;
    let streaming = Boolean(init.streaming);
    let idleMs = 0;
    let sleeping = !streaming;
    let energy = 0;
    let dropClockMs = 0;
    let bubbleClockMs = 0;
    let seed = 1337;
    const droplets = [];
    const bubbles = [];

    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const wake = () => {
      idleMs = 0;
      sleeping = false;
    };

    const impulseAt = (normX = 0.5, strength = 0.25) => {
      const cx = clamp(Number(normX) || 0.5, 0, 1) * (nodeCount - 1);
      const amp = clamp(Number(strength) || 0, -1.5, 1.5);
      for (let i = 0; i < nodeCount; i++) {
        const dist = Math.abs(i - cx);
        if (dist < 3.5) {
          const weight = 1 - dist / 3.5;
          velocities[i] += amp * weight * 1.8;
        }
      }
      wake();
    };

    const slosh = (impulse = 0.4, tiltDelta = 0.25) => {
      const imp = clamp(Number(impulse) || 0, -2, 2);
      const td = clamp(Number(tiltDelta) || 0, -1.2, 1.2);
      tilt = clamp(tilt + td, -1, 1);
      tiltVelocity += td * 2.5;
      const mid = (nodeCount - 1) / 2;
      for (let i = 0; i < nodeCount; i++) {
        const lever = (i - mid) / Math.max(1, mid);
        velocities[i] += lever * imp * 2.2;
      }
      wake();
    };

    const drag = (dx = 0, dy = 0) => {
      const nx = clamp(Number(dx) || 0, -60, 60) / 48;
      const ny = clamp(Number(dy) || 0, -60, 60) / 60;
      slosh(nx * 0.65, nx * 0.45);
      if (Math.abs(ny) > 0.02) {
        impulseAt(0.5, ny * 0.35);
      }
    };

    const setFill = next => {
      const num = Number(next);
      if (!Number.isFinite(num)) return;
      const norm = clamp(num > 1 ? num / 100 : num, 0, 1);
      if (Math.abs(norm - targetFill) > 1e-4) {
        targetFill = norm;
        wake();
      }
    };

    const setStreaming = next => {
      const flag = Boolean(next);
      if (flag !== streaming) {
        streaming = flag;
        if (streaming) wake();
      }
    };

    const step = (dtMs = 16) => {
      const clampedMs = clamp(Number(dtMs) || 16, 1, 64);
      const dt = clampedMs / 1000;

      if (sleeping && !streaming && Math.abs(targetFill - fill) < 1e-4) {
        return {
          sleeping: true,
          energy: 0,
          fill,
          tilt: 0,
          heights: Array.from(heights),
          droplets: [],
          bubbles: []
        };
      }

      fill += (targetFill - fill) * Math.min(1, dt * 8);

      const tiltStiff = 28;
      const tiltDamp = 6.5;
      const tiltAcc = -tiltStiff * tilt - tiltDamp * tiltVelocity;
      tiltVelocity += tiltAcc * dt;
      tilt = clamp(tilt + tiltVelocity * dt, -1, 1);

      const stiffness = 42;
      const damping = 5.2;
      const spread = 28;
      const mid = (nodeCount - 1) / 2;

      for (let i = 0; i < nodeCount; i++) {
        const left = i > 0 ? heights[i - 1] : heights[i];
        const right = i < nodeCount - 1 ? heights[i + 1] : heights[i];
        const neighborForce = spread * (left + right - 2 * heights[i]);
        const tiltForce = tilt * ((i - mid) / Math.max(1, mid)) * 6.0;
        const acc = -stiffness * heights[i] - damping * velocities[i] + neighborForce + tiltForce;
        velocities[i] += acc * dt;
        nextHeights[i] = clamp(heights[i] + velocities[i] * dt, -0.35, 0.35);
      }

      for (let i = 0; i < nodeCount; i++) {
        heights[i] = nextHeights[i];
      }

      const surfaceY = 1 - fill;

      if (streaming) {
        dropClockMs += clampedMs;
        bubbleClockMs += clampedMs;
        if (dropClockMs >= 260 && droplets.length < 4 && surfaceY > 0.14) {
          dropClockMs = 0;
          droplets.push({
            x: 0.25 + nextRand() * 0.5,
            y: 0.04,
            vy: 0.25 + nextRand() * 0.2,
            radius: 1.6 + nextRand() * 1.1
          });
        }
        if (bubbleClockMs >= 210 && bubbles.length < 7 && fill > 0.08) {
          bubbleClockMs = 0;
          bubbles.push({
            x: 0.18 + nextRand() * 0.64,
            y: 0.96,
            vy: -(0.22 + nextRand() * 0.22),
            phase: nextRand() * Math.PI * 2,
            radius: 1.1 + nextRand() * 1.4,
            alpha: 0.45 + nextRand() * 0.35
          });
        }
      }

      for (let i = droplets.length - 1; i >= 0; i--) {
        const d = droplets[i];
        d.vy += 1.9 * dt;
        d.y += d.vy * dt;
        if (d.y >= surfaceY) {
          impulseAt(d.x, 0.12);
          droplets.splice(i, 1);
        }
      }

      for (let i = bubbles.length - 1; i >= 0; i--) {
        const b = bubbles[i];
        b.phase += dt * 5;
        b.y += b.vy * dt;
        b.x = clamp(b.x + Math.sin(b.phase) * 0.03 * dt, 0.12, 0.88);
        if (b.y <= surfaceY + 0.01 || fill <= 0.02) {
          bubbles.splice(i, 1);
        }
      }

      let totalE = Math.abs(tilt) + Math.abs(tiltVelocity) * 0.2 + Math.abs(targetFill - fill) * 4;
      for (let i = 0; i < nodeCount; i++) {
        totalE += Math.abs(heights[i]) + Math.abs(velocities[i]) * 0.25;
      }
      totalE += (droplets.length + bubbles.length) * 0.15;
      energy = totalE;

      if (!streaming && energy < 0.025) {
        idleMs += clampedMs;
        if (idleMs >= 1100) {
          for (let i = 0; i < nodeCount; i++) {
            heights[i] = 0;
            velocities[i] = 0;
          }
          tilt = 0;
          tiltVelocity = 0;
          fill = targetFill;
          energy = 0;
          sleeping = true;
        }
      } else {
        idleMs = 0;
        sleeping = false;
      }

      return {
        sleeping,
        energy,
        fill,
        tilt,
        heights: Array.from(heights),
        droplets: droplets.map(d => ({ ...d })),
        bubbles: bubbles.map(b => ({ ...b }))
      };
    };

    const getState = () => ({
      fill,
      targetFill,
      tilt,
      tiltVelocity,
      streaming,
      sleeping,
      idleMs,
      energy,
      nodeCount,
      heights: Array.from(heights),
      droplets: droplets.map(d => ({ ...d })),
      bubbles: bubbles.map(b => ({ ...b }))
    });

    return {
      step,
      slosh,
      drag,
      impulseAt,
      setFill,
      setStreaming,
      getState
    };
  }

  function renderTriggerVialSvg({ percent = 0, streaming = false } = {}) {
    const pct = clamp(Number.isFinite(Number(percent)) ? Number(percent) : 0, 0, 100);
    const toneColor = pct >= 95 ? '#EF4444' : pct >= 80 ? '#F59E0B' : '#38BDF8';
    const glowColor = pct >= 95 ? 'rgba(239,68,68,0.45)' : pct >= 80 ? 'rgba(245,158,11,0.45)' : 'rgba(56,189,248,0.45)';
    const innerTop = 3.5;
    const innerHeight = 10.5;
    const fillHeight = Number(((pct / 100) * innerHeight).toFixed(2));
    const fillY = Number((innerTop + innerHeight - fillHeight).toFixed(2));
    const clipId = `agy-vial-clip-${Math.round(pct)}`;
    const streamingDot = streaming
      ? `<circle cx="8" cy="4.2" r="0.85" fill="${toneColor}" opacity="0.95" />`
      : '';
    const markup = [
      `<svg xmlns="${SVG_NS}" width="16" height="16" viewBox="0 0 16 16" fill="none" data-testid="agy-trigger-vial-svg" style="filter:drop-shadow(0 0 2px ${glowColor})">`,
      `<defs><clipPath id="${clipId}"><rect x="5" y="3.5" width="6" height="10.5" rx="3" /></clipPath></defs>`,
      `<path d="M5.5 2h5M6 2v1.8a2.5 2.5 0 0 0-1 2v5.7a3 3 0 0 0 6 0V5.8a2.5 2.5 0 0 0-1-2V2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />`,
      `<g clip-path="url(#${clipId})">`,
      fillHeight > 0 ? `<rect x="4.5" y="${fillY}" width="7" height="${fillHeight + 1}" fill="${toneColor}" opacity="0.86" />` : '',
      fillHeight > 0 ? `<path d="M4.5 ${fillY} Q 8 ${Math.max(2.5, fillY - 0.8)} 11.5 ${fillY}" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="0.7" fill="none" />` : '',
      `</g>`,
      streamingDot,
      `</svg>`
    ].join('');

    return {
      tag: 'svg',
      width: 16,
      height: 16,
      viewBox: '0 0 16 16',
      percent: pct,
      streaming: Boolean(streaming),
      color: toneColor,
      attrs: {
        width: 16,
        height: 16,
        viewBox: '0 0 16 16',
        fill: 'none',
        'data-testid': 'agy-trigger-vial-svg',
        'aria-hidden': 'true'
      },
      markup,
      toNode(doc = globalThis.document) {
        if (!doc) return null;
        const svg = createSvgEl(doc, 'svg', {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          'data-testid': 'agy-trigger-vial-svg',
          'aria-hidden': 'true'
        });
        if (svg.style) svg.style.filter = `drop-shadow(0 0 2px ${glowColor})`;
        const defs = createSvgEl(doc, 'defs');
        const cp = createSvgEl(doc, 'clipPath', { id: clipId });
        cp.appendChild?.(createSvgEl(doc, 'rect', { x: 5, y: 3.5, width: 6, height: 10.5, rx: 3 }));
        defs.appendChild?.(cp);
        svg.appendChild?.(defs);
        svg.appendChild?.(createSvgEl(doc, 'path', {
          d: 'M5.5 2h5M6 2v1.8a2.5 2.5 0 0 0-1 2v5.7a3 3 0 0 0 6 0V5.8a2.5 2.5 0 0 0-1-2V2',
          stroke: 'currentColor',
          'stroke-width': '1.3',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: '0.88'
        }));
        const g = createSvgEl(doc, 'g', { 'clip-path': `url(#${clipId})` });
        if (fillHeight > 0) {
          g.appendChild?.(createSvgEl(doc, 'rect', {
            x: 4.5,
            y: fillY,
            width: 7,
            height: fillHeight + 1,
            fill: toneColor,
            opacity: '0.86'
          }));
        }
        svg.appendChild?.(g);
        if (streaming) {
          svg.appendChild?.(createSvgEl(doc, 'circle', {
            cx: 8,
            cy: 4.2,
            r: 0.85,
            fill: toneColor,
            opacity: '0.95'
          }));
        }
        return svg;
      }
    };
  }

  function createStandalonePopoverVial(containerEl, initialProps = {}, hooks = {}) {
    const doc = globalThis.document;
    if (!containerEl || !doc) return null;
    let props = { ...initialProps };
    const uiText = (zh, en) => {
      if (typeof hooks.uiText === 'function') return hooks.uiText(zh, en);
      if (typeof props.uiText === 'function') return props.uiText(zh, en);
      if (typeof globalThis.__agyToZhTw === 'function' && props.language === 'zh-TW') return globalThis.__agyToZhTw(zh);
      return props.language === 'en' ? en : zh;
    };

    const computePct = p => (
      p.percent != null
        ? clamp(Number(p.percent), 0, 100)
        : (p.maxTokens > 0 ? clamp((Number(p.usedTokens || 0) / Number(p.maxTokens)) * 100, 0, 100) : 0)
    );

    const physics = createVialPhysics({
      fill: computePct(props) / 100,
      streaming: Boolean(props.streaming)
    });

    const root = doc.createElement('div');
    root.setAttribute?.('data-testid', 'agy-popover-vial-root');
    root.setAttribute?.('data-agy-optics-el', 'popover-vial');

    const canvas = doc.createElement('canvas');
    canvas.width = 96;
    canvas.height = 200;
    canvas.setAttribute?.('width', '96');
    canvas.setAttribute?.('height', '200');
    canvas.setAttribute?.('data-testid', 'agy-popover-vial-canvas');
    if (canvas.style) canvas.style.cssText = 'width:96px;height:200px;flex-shrink:0;cursor:grab;touch-action:none';

    const infoCol = doc.createElement('div');
    infoCol.className = 'agy-vial-breakdown';

    const headline = doc.createElement('div');
    headline.setAttribute?.('data-testid', 'agy-vial-headline');
    if (headline.style) headline.style.fontWeight = '600';

    const slicesWrap = doc.createElement('div');
    if (slicesWrap.style) slicesWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px';

    const metricsRow = doc.createElement('div');
    metricsRow.setAttribute?.('data-testid', 'agy-vial-metrics');
    if (metricsRow.style) metricsRow.style.cssText = 'font-size:11px;opacity:0.75;display:flex;gap:8px';

    let compactBtn = null;
    let activeSlice = '';
    let localRafId = null;

    const sliceDefs = [
      { key: 'system', testId: 'agy-vial-slice-system', color: '#EA580C', label: () => uiText('系统与规则', 'System & rules'), field: 'systemTokens' },
      { key: 'messages', testId: 'agy-vial-slice-messages', color: '#2563EB', label: () => uiText('对话消息', 'Messages'), field: 'messageTokens' },
      { key: 'tools', testId: 'agy-vial-slice-tools', color: '#0D9488', label: () => uiText('工具输出', 'Tool outputs'), field: 'toolTokens' }
    ];

    const drawVialCanvas = () => {
      const ctx = canvas.getContext?.('2d');
      if (!ctx) return;
      const st = physics.getState();
      const w = 96;
      const h = 200;
      ctx.clearRect(0, 0, w, h);

      const padX = 14;
      const topY = 14;
      const tubeW = w - padX * 2;
      const tubeH = h - 28;
      const waterBaseY = topY + tubeH * (1 - st.fill);

      ctx.save();
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(padX, topY, tubeW, tubeH, 16);
      } else {
        ctx.rect(padX, topY, tubeW, tubeH);
      }
      ctx.clip();

      const pts = st.heights;
      ctx.beginPath();
      ctx.moveTo(padX, topY + tubeH);
      for (let i = 0; i < pts.length; i++) {
        const px = padX + (i / Math.max(1, pts.length - 1)) * tubeW;
        const py = clamp(waterBaseY + pts[i] * 26, topY, topY + tubeH);
        ctx.lineTo(px, py);
      }
      ctx.lineTo(padX + tubeW, topY + tubeH);
      ctx.closePath();

      const pctNow = st.fill * 100;
      ctx.fillStyle = activeSlice === 'system'
        ? 'rgba(234,88,12,0.78)'
        : activeSlice === 'tools'
          ? 'rgba(13,148,136,0.78)'
          : pctNow >= 95
            ? 'rgba(239,68,68,0.78)'
            : pctNow >= 80
              ? 'rgba(245,158,11,0.78)'
              : 'rgba(56,189,248,0.75)';
      ctx.fill();

      for (const d of st.droplets) {
        ctx.beginPath();
        ctx.arc(padX + d.x * tubeW, topY + d.y * tubeH, d.radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(125,211,252,0.9)';
        ctx.fill();
      }
      for (const b of st.bubbles) {
        ctx.beginPath();
        ctx.arc(padX + b.x * tubeW, topY + b.y * tubeH, b.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,${b.alpha.toFixed(2)})`;
        ctx.fill();
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(padX, topY, tubeW, tubeH, 16);
      } else {
        ctx.rect(padX, topY, tubeW, tubeH);
      }
      ctx.stroke();
    };

    const sliceNodes = sliceDefs.map(def => {
      const rowEl = doc.createElement('div');
      rowEl.className = 'agy-vial-slice';
      rowEl.setAttribute?.('data-testid', def.testId);
      const left = doc.createElement('span');
      const right = doc.createElement('span');
      rowEl.appendChild?.(left);
      rowEl.appendChild?.(right);
      rowEl.addEventListener?.('pointerenter', () => {
        activeSlice = def.key;
        rowEl.setAttribute?.('data-active', 'true');
        drawVialCanvas();
      });
      rowEl.addEventListener?.('pointerleave', () => {
        activeSlice = '';
        rowEl.removeAttribute?.('data-active');
        drawVialCanvas();
      });
      slicesWrap.appendChild?.(rowEl);
      return { def, rowEl, left, right };
    });

    const renderInfo = () => {
      const pct = computePct(props);
      headline.textContent = `${Math.round(pct)}% (${formatTokens(props.usedTokens)} / ${formatTokens(props.maxTokens)})`;

      for (const { def, left, right } of sliceNodes) {
        left.textContent = def.label();
        right.textContent = formatTokens(props[def.field] || 0);
      }

      const tpsText = props.tps != null ? `${props.tps} tok/s` : '';
      const ttftText = props.ttftMs != null ? `${Math.round(props.ttftMs)}ms` : '';
      metricsRow.textContent = [tpsText, ttftText].filter(Boolean).join(' / ');

      if (pct >= 80) {
        if (!compactBtn) {
          compactBtn = doc.createElement('button');
          compactBtn.type = 'button';
          compactBtn.setAttribute?.('data-testid', 'agy-vial-compact-btn');
          compactBtn.textContent = uiText('填入 /compact', 'Insert /compact');
          compactBtn.addEventListener?.('click', () => {
            if (typeof props.onCompact === 'function') props.onCompact('/compact');
            else if (typeof props.onInsertText === 'function') props.onInsertText('/compact');
            else hooks.onInsertText?.('/compact');
          });
          infoCol.appendChild?.(compactBtn);
        }
      } else if (compactBtn) {
        compactBtn.remove?.();
        compactBtn = null;
      }
    };

    const wake = () => {
      if (typeof hooks.wake === 'function') {
        hooks.wake();
        return;
      }
      if (localRafId != null) return;
      const raf = typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame.bind(globalThis)
        : (cb => setTimeout(() => cb(nowMs()), 16));
      let prev = nowMs();
      const stepLoop = ts => {
        localRafId = null;
        const cur = Number.isFinite(ts) ? ts : nowMs();
        const dt = clamp(cur - prev, 1, 64);
        prev = cur;
        const res = physics.step(dt);
        drawVialCanvas();
        if (!res.sleeping) localRafId = raf(stepLoop);
      };
      localRafId = raf(stepLoop);
    };

    let dragging = false;
    let lastPointerX = 0;
    let lastPointerY = 0;

    canvas.addEventListener?.('pointerdown', e => {
      dragging = true;
      lastPointerX = Number(e.clientX ?? 0);
      lastPointerY = Number(e.clientY ?? 0);
      physics.impulseAt(0.5, 0.2);
      wake();
    });
    canvas.addEventListener?.('pointermove', e => {
      if (!dragging) return;
      const cx = Number(e.clientX ?? lastPointerX);
      const cy = Number(e.clientY ?? lastPointerY);
      physics.drag(cx - lastPointerX, cy - lastPointerY);
      lastPointerX = cx;
      lastPointerY = cy;
      wake();
    });
    const stopDrag = () => { dragging = false; };
    canvas.addEventListener?.('pointerup', stopDrag);
    canvas.addEventListener?.('pointerleave', stopDrag);

    infoCol.appendChild?.(headline);
    infoCol.appendChild?.(slicesWrap);
    infoCol.appendChild?.(metricsRow);
    root.appendChild?.(canvas);
    root.appendChild?.(infoCol);
    containerEl.appendChild?.(root);

    renderInfo();
    drawVialCanvas();
    if (!physics.getState().sleeping) wake();

    return {
      physics,
      stepAndDraw(dtMs = 16) {
        const res = physics.step(dtMs);
        drawVialCanvas();
        return res;
      },
      update(nextProps = {}) {
        props = { ...props, ...nextProps };
        physics.setFill(computePct(props) / 100);
        physics.setStreaming(Boolean(props.streaming));
        renderInfo();
        drawVialCanvas();
        if (!physics.getState().sleeping) wake();
      },
      unmount() {
        if (localRafId != null) {
          const caf = typeof globalThis.cancelAnimationFrame === 'function'
            ? globalThis.cancelAnimationFrame.bind(globalThis)
            : clearTimeout;
          caf(localRafId);
          localRafId = null;
        }
        hooks.onUnmount?.();
        canvas.width = 0;
        canvas.height = 0;
        root.remove?.();
      }
    };
  }

  function createOptics(env = {}) {
    const doc = globalThis.document;
    const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null;
    const getUiText = (zh, en) => {
      if (typeof env.uiText === 'function') return env.uiText(zh, en);
      const lang = currentOpts.language || 'zh-CN';
      if (lang === 'en') return en;
      if (lang === 'zh-TW' && typeof globalThis.__agyToZhTw === 'function') return globalThis.__agyToZhTw(zh);
      return zh;
    };

    let currentOpts = { ...DEFAULT_OPTS, ...(typeof env.options === 'function' ? env.options() : null) };
    let currentExecSignal = null;
    let disposed = false;

    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const listenerOpts = ac ? { signal: ac.signal } : undefined;
    const listenerCaptureOpts = ac ? { capture: true, signal: ac.signal } : { capture: true };

    const activeTimers = new Set();
    const safeTimeout = (fn, ms) => {
      const id = setTimeout(() => {
        activeTimers.delete(id);
        if (!disposed) fn();
      }, ms);
      activeTimers.add(id);
      return id;
    };

    const rafFn = typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : (cb => setTimeout(() => cb(nowMs()), 16));
    const cafFn = typeof globalThis.cancelAnimationFrame === 'function'
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : clearTimeout;

    const isReducedMotion = () => {
      try {
        return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
      } catch {
        return false;
      }
    };
    let winBlurred = false;
    const isWindowHidden = () => Boolean(doc?.hidden || winBlurred);

    const effectiveMotionLevel = () => {
      if (currentOpts.enabled === false) return 'off';
      if (isReducedMotion()) return 'off';
      return currentOpts.motionLevel || 'off';
    };

    // Centralized 0fps-enforcing animation scheduler
    const tasks = new Map();
    let rafId = null;
    let lastTickAt = 0;
    let lastFrameDispatchAt = 0;

    const stopLoop = () => {
      if (rafId != null) {
        cafFn(rafId);
        rafId = null;
      }
      lastTickAt = 0;
      lastFrameDispatchAt = 0;
    };

    const hasActiveTasks = () => {
      for (const task of tasks.values()) {
        if (task.active) return true;
      }
      return false;
    };

    const pump = ts => {
      rafId = null;
      if (disposed || isWindowHidden() || !hasActiveTasks()) {
        stopLoop();
        return;
      }
      const now = Number.isFinite(ts) ? ts : nowMs();
      const fpsCap = Number(currentOpts.targetFps);
      const minInterval = fpsCap > 0 ? (1000 / fpsCap) * 0.9 : 0;
      if (minInterval > 0 && lastFrameDispatchAt > 0 && now - lastFrameDispatchAt < minInterval) {
        rafId = rafFn(pump);
        return;
      }
      const dt = lastTickAt > 0 ? clamp(now - lastTickAt, 1, 250) : 16;
      lastTickAt = now;
      lastFrameDispatchAt = now;

      for (const task of tasks.values()) {
        if (!task.active) continue;
        try {
          const keepGoing = task.tick(dt);
          if (keepGoing === false) task.active = false;
        } catch {
          task.active = false;
        }
      }
      if (!disposed && !isWindowHidden() && hasActiveTasks()) {
        rafId = rafFn(pump);
      } else {
        stopLoop();
      }
    };

    const scheduleWake = taskId => {
      if (disposed) return;
      const task = tasks.get(taskId);
      if (task) task.active = true;
      if (isWindowHidden() || rafId != null || !hasActiveTasks()) return;
      lastTickAt = nowMs();
      lastFrameDispatchAt = 0;
      rafId = rafFn(pump);
    };

    const registerTask = (id, tick) => {
      tasks.set(id, { active: false, tick });
    };

    const sleepTask = id => {
      const task = tasks.get(id);
      if (task) task.active = false;
      if (!hasActiveTasks()) stopLoop();
    };

    // 1. Style injection & Document attribute tracking
    let styleEl = null;
    let lastCssText = '';
    const appliedRootAttrs = new Set();
    const appliedRootVars = new Set();
    // The native client writes its theme to the same inline html style, so keep its value to hand back.
    const nativeRootVars = new Map();
    let lastResolvedPalette = 'native';
    let lastIsDark = true;

    const setRootAttr = (name, val) => {
      const html = doc?.documentElement;
      if (!html) return;
      if (val == null || val === false || val === '') {
        if (appliedRootAttrs.has(name)) {
          html.removeAttribute?.(name);
          appliedRootAttrs.delete(name);
        }
      } else {
        const str = val === true ? '' : String(val);
        if (html.getAttribute?.(name) !== str) {
          html.setAttribute?.(name, str);
        }
        appliedRootAttrs.add(name);
      }
    };

    const setRootVar = (name, val) => {
      const html = doc?.documentElement;
      if (!html?.style) return;
      const style = html.style;
      const saved = nativeRootVars.get(name);
      if (val == null || val === '') {
        if (appliedRootVars.has(name)) {
          // Only undo our own write; if the native theme rewrote the var since, its value stays.
          if (!saved || style.getPropertyValue?.(name) === saved.mine) {
            if (saved?.native) style.setProperty?.(name, saved.native);
            else style.removeProperty?.(name);
          }
          appliedRootVars.delete(name);
          nativeRootVars.delete(name);
        }
      } else {
        const current = style.getPropertyValue?.(name) || '';
        const native = saved && current === saved.mine ? saved.native : current;
        style.setProperty?.(name, String(val));
        nativeRootVars.set(name, { native, mine: style.getPropertyValue?.(name) || String(val) });
        appliedRootVars.add(name);
      }
    };

    const buildCss = (opts, isDark, paletteKey, themeVars) => {
      if (opts.enabled === false) return '';
      const chunks = [];
      const ambient = clamp(Number(opts.ambientIntensity ?? 70), 0, 100) / 100;
      const radiusMap = { sharp: '4px', soft: '16px' };
      const radius = radiusMap[opts.cornerStyle] || '';
      const font = CODE_FONTS[opts.codeFont] || '';

      if (paletteKey !== 'native') {
        const dualDecl = computeLightDarkCssDecls(paletteKey, opts, isDark);
        const varDecl = dualDecl || Object.entries(themeVars).map(([k, v]) => `${k}:${v}`).join(';');
        const hasWp = paletteKey === 'custom' && Boolean(liveWallpaperState.dataUrl);
        chunks.push(`:root{${varDecl};--agy-ambient:${ambient.toFixed(2)}}`);
        // Prism finish shared by every theme. 2.38 paints the frame and sidebar from --shell-canvas on .agy-shell,
        // and the workspace-nav drawer cards carry their own fixed palette, so both are pointed at the theme here.
        const on = 'html[data-agy-optics-palette]:not([data-agy-optics-palette="native"])';
        const mix = (color, pct) => `color-mix(in srgb,${color} ${pct}%,transparent)`;
        const atmoP = Math.round((isDark ? 18 : 11) * (0.55 + ambient * 0.45));
        const atmoS = Math.round((isDark ? 14 : 9) * (0.55 + ambient * 0.45));
        chunks.push(
          `${on} :is(.agy-shell,.agy-inset-shell){--shell-canvas:var(--sidebar)!important}`
          + `${on},${on} :is(.dark,.theme-dark,[data-theme="dark"]){`
          + `--agy-sb-canvas:var(--sidebar)!important;--agy-drawer-bg:color-mix(in srgb,var(--card) 55%,var(--sidebar))!important;--agy-drawer-hdr-bg:transparent!important;`
          + `--agy-drawer-border:var(--border)!important;--agy-drawer-div:var(--border)!important;--agy-drawer-active-bg:${mix('var(--primary)', 14)}!important;`
          + `--agy-drawer-active-border:color-mix(in srgb,var(--primary) 45%,var(--border))!important;--agy-pocket-bg:${mix('var(--foreground)', 4)}!important;--agy-pocket-border:var(--border)!important;`
          + `--agy-seg-track:var(--secondary)!important;--agy-seg-thumb:var(--card)!important;--agy-seg-text:var(--muted-foreground)!important;--agy-seg-active-text:var(--foreground)!important;`
          + `--agy-sec-fg:var(--muted-foreground)!important;--agy-proj-fg:var(--foreground)!important;--agy-folder-open:var(--primary)!important;--agy-folder-closed:var(--muted-foreground)!important;`
          + `--agy-row-fg:var(--secondary-foreground)!important;--agy-row-meta:var(--muted-foreground)!important;--agy-row-hover:${mix('var(--foreground)', 6)}!important;`
          + `--agy-proj-btn-hover:${mix('var(--foreground)', 8)}!important;--agy-row-sel-bg:${mix('var(--primary)', 14)}!important;--agy-row-sel-fg:var(--primary)!important}`
          // Antigravity always paints a spinner under the terminal for the opaque xterm to cover; see-through themes let it show forever.
          + `${on} [data-testid="terminal-active"]:has(.xterm)>.pointer-events-none.absolute.inset-0{display:none!important}`
          // Open chat: faint wash plus a 2px accent rail on the left edge.
          + `${on} [data-testid="conversation-row-sidebar"][data-selected="true"],${on} .agy-priority-item[data-current="true"]{background:${mix('var(--primary)', 12)}!important;box-shadow:inset 2px 0 0 var(--agy-accent,var(--primary))}`
          // Atmospheric horizon light across chat canvas and Antigravity Max panel when using curated themes.
          + (!hasWp ? `${on} :is([data-testid="conversation-view"],.pt-page){background-image:radial-gradient(92% 42% at 18% -6%,${mix('var(--primary)', atmoP)},transparent 70%),radial-gradient(80% 38% at 86% -4%,${mix('var(--agy-aura-2,var(--primary))', atmoS)},transparent 68%),radial-gradient(62% 32% at 50% 104%,${mix('var(--primary)', Math.max(4, Math.round(atmoP * 0.4)))},transparent 72%)}` : '')
          // Recessed glass code blocks and harmonized text selection.
          + `${on} :is([data-testid="agent-response"],[data-markdown-root]) pre{background:color-mix(in srgb,var(--sidebar) 70%,var(--card))!important;border:1px solid color-mix(in srgb,var(--primary) 16%,var(--border))!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}`
          + `${on} ::selection{background:${mix('var(--primary)', 28)};color:var(--foreground)}`
          // Frosted menus and companion drawer (prevent nested menu double-borders inside bordered popups in light themes).
          + `${on} [role="menu"]{background:${mix('var(--popover)', 88)}!important;backdrop-filter:blur(18px) saturate(1.3)}`
          + `${on}:not(.dark) :is([data-testid="model-selector-panel"],[data-testid="context-menu-popup"],[data-testid="context-menu-submenu-popup"])>[role="menu"]{border:0!important;box-shadow:none!important}`
          + `${on} .pt-companion-drawer{background:${mix('var(--card)', 86)}!important;backdrop-filter:blur(20px) saturate(1.25)}`
        );
        if (hasWp) {
          const wpShow = clamp(Number(opts.wallpaperOpacity ?? 78), 15, 100) / 100;
          const scrimAlpha = Math.max(0, (1 - wpShow) * 0.84).toFixed(2);
          const edgeAlpha = Math.min(0.88, (1 - wpShow) * 0.96 + 0.04).toFixed(2);
          const wpBlur = clamp(Math.round(Number(opts.wallpaperBlur ?? 0)), 0, 32);
          const posY = clamp(Math.round(Number(opts.wallpaperPosY ?? 50)), 0, 100);
          const useContain = opts.wallpaperFit !== 'cover';
          const baseCanvas = isDark ? '#080C12' : '#EAE6DF';
          const scrimBg = isDark
            ? `radial-gradient(84% 68% at 50% 50%,rgba(8,12,18,${scrimAlpha}) 0%,rgba(6,9,14,${edgeAlpha}) 100%)`
            : `radial-gradient(84% 68% at 50% 50%,rgba(248,246,242,${scrimAlpha}) 0%,rgba(240,238,232,${edgeAlpha}) 100%)`;
          const replyGlass = isDark ? 'rgba(10,15,22,0.58)' : 'rgba(255,255,255,0.68)';
          chunks.push(
            `html[data-agy-optics-wallpaper="1"]{background:${baseCanvas}!important;color:var(--foreground)!important;--content:transparent!important}`
            + `html[data-agy-optics-wallpaper="1"] body{background:transparent!important;color:var(--foreground)!important;position:relative}`
            + `[data-agy-optics-el="wallpaper"]{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;background:${baseCanvas}}`
            // Fill spare space behind the complete photo when the viewport and image proportions differ.
            + `[data-agy-optics-el="wallpaper"]>[data-agy-optics-wp-echo="1"]{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 50%;display:${useContain ? 'block' : 'none'};transform:scale(1.12);filter:blur(${Math.max(34, wpBlur + 30)}px) saturate(1.16);opacity:0.86}`
            + `[data-agy-optics-el="wallpaper"]>[data-agy-optics-wp-img="1"]{position:relative;width:100%;height:100%;object-fit:${useContain ? 'contain' : 'cover'};object-position:center ${useContain ? 50 : posY}%;display:block;transform:${useContain ? 'none' : 'scale(1.01)'}${wpBlur > 0 ? `;filter:blur(${wpBlur}px) saturate(1.06)` : ';filter:saturate(1.04)'}}`
            + `[data-agy-optics-el="wallpaper"]>[data-agy-optics-wp-scrim="1"]{position:absolute;inset:0;background:${scrimBg}}`
            + `html[data-agy-optics-wallpaper="1"] #root{position:relative;z-index:1;background:transparent!important}`
            // Clear every opaque layout wrapper between #root and the chat / settings / home panes while preserving cards, modals, menus, drawers, and composer.
            + `html[data-agy-optics-wallpaper="1"] :is(.agy-shell,.agy-inset-shell,[data-testid="conversation-view"],[data-testid="home-greeting"],.pt-page),`
            + `html[data-agy-optics-wallpaper="1"] #root :is(div,main,section):not([role="dialog"]):not([role="menu"]):not(.pt-companion-drawer):not(.pt-card):not(.pt-mod-card):not(.surface-composer-card):not([data-testid="user-message-bubble"]):not([data-testid="agent-response"]):has([data-testid="conversation-view"],[data-testid="user-input-step"],[data-testid="agent-response"],[data-testid="home-greeting"],.pt-page){background:transparent!important;background-color:transparent!important;--shell-canvas:transparent!important;--content:transparent!important}`
            + `html[data-agy-optics-wallpaper="1"] [data-testid="agent-response"]{background:${replyGlass};backdrop-filter:blur(12px) saturate(1.15);border:1px solid var(--border);border-radius:14px;padding:10px 14px}`
            + `html[data-agy-optics-wallpaper="1"] #root aside{background:var(--sidebar)!important;backdrop-filter:blur(14px)}`
            + `html[data-agy-optics-wallpaper="1"] :is(.pt-card,.pt-mod-card,.pt-settings-pill-btn,.pt-settings-master-pill,.pt-settings-search){backdrop-filter:blur(16px)}`
          );
        }
        if (!opts.userBubbleTint) {
          const glassBg = `linear-gradient(135deg,color-mix(in srgb,var(--primary) ${isDark ? 18 : 12}%,var(--card)),color-mix(in srgb,var(--agy-aura-2,var(--primary)) ${isDark ? 9 : 6}%,var(--card)))`;
          chunks.push(
            `html[data-agy-optics-palette]:not([data-agy-optics-palette="native"]):not([data-agy-user-bubble]) [data-testid="user-input-step"] [data-testid="user-message-bubble"]{background:${glassBg};backdrop-filter:blur(14px) saturate(1.2);border:1px solid color-mix(in srgb,var(--primary) 26%,var(--border));box-shadow:inset 0 1px 0 rgba(255,255,255,.10),0 6px 20px -8px rgba(0,0,0,.18)}`
          );
        }
      } else {
        chunks.push(`:root{--agy-ambient:${ambient.toFixed(2)}}`);
      }

      if (opts.fontSmoothing === false) {
        chunks.push(`:root[data-agy-font-smoothing="off"],:root[data-agy-font-smoothing="off"] body{-webkit-font-smoothing:auto!important}`);
      } else if (paletteKey !== 'native') {
        chunks.push(`:root{-webkit-font-smoothing:antialiased}`);
      }

      if (radius) {
        chunks.push(
          `:root{--agy-radius:${radius};--agy-card-radius:${radius};--radius:${radius}}`
          + `.surface-composer-card,[data-testid="user-message-bubble"],[data-testid="agent-response"] pre,[role="dialog"]{border-radius:${radius}!important}`
        );
      }

      if (font || opts.codeLigatures) {
        const fontDecl = font ? `--font-mono:${font};font-family:${font};` : '';
        const ligDecl = opts.codeLigatures
          ? 'font-variant-ligatures:normal;font-feature-settings:"liga" 1,"calt" 1;'
          : (font ? 'font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;' : '');
        chunks.push(
          `pre,code,pre code,[data-markdown-root] code,.monaco-editor{${fontDecl}${ligDecl}}`
        );
      }

      if (opts.sidebarCompact) {
        chunks.push(
          `[data-testid="conversation-row-sidebar"],.agy-sidebar-row{min-height:26px!important;height:auto!important;padding-top:2px!important;padding-bottom:2px!important}`
          + `:is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):is(.items-start,[data-subtext]:not([data-subtext=""])){padding-top:4px!important;padding-bottom:4px!important}`
        );
      }

      if (opts.sidebarNavFold) {
        chunks.push(
          `[data-agy-nav-folded="true"]{display:none!important}`
          + `[data-testid="agy-nav-fold-toggle"]{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;margin:2px 6px;border:1px solid var(--border);border-radius:6px;background:transparent;color:var(--muted-foreground);font-size:11.5px;cursor:pointer}`
          + `[data-testid="agy-nav-fold-toggle"]:hover{background:var(--secondary);color:var(--foreground)}`
        );
      }

      if (opts.composerRestyle) {
        const cardRadius = opts.cornerStyle === 'sharp' ? '16px' : opts.cornerStyle === 'soft' ? '26px' : '22px';
        const themed = paletteKey !== 'native';
        const cardBg = isDark ? 'color-mix(in srgb,var(--card,#141418) 96%,#1d1f26)' : (themed ? 'color-mix(in srgb,var(--card) 60%,#ffffff)' : '#ffffff');
        const cardBorder = isDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.10)';
        const cardFocusBorder = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.20)';
        // Themes add Prism's soft dual-tone accent glow pooling under the composer.
        const glow = themed ? `,0 34px 110px -26px color-mix(in srgb,var(--agy-accent,var(--primary)) ${Math.round(ambient * 55)}%,transparent),0 24px 76px -28px color-mix(in srgb,var(--agy-aura-2,var(--primary)) ${Math.round(ambient * 38)}%,transparent)` : '';
        const cardShadow = (isDark
          ? `0 10px 28px -8px rgba(0,0,0,${(0.32 * ambient + 0.16).toFixed(2)}),inset 0 1px 0 rgba(255,255,255,0.06)`
          : `0 2px 14px -2px rgba(15,23,42,${(0.06 * ambient + 0.03).toFixed(2)}),0 1px 2px rgba(15,23,42,0.04)`) + glow;
        const hoverWash = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.05)';
        const sendBg = isDark ? '#f4f4f6' : '#111215';
        const sendFg = isDark ? '#0e0f12' : '#ffffff';
        const sendDisabledBg = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)';
        const sendDisabledFg = isDark ? 'rgba(255,255,255,0.34)' : 'rgba(15,23,42,0.28)';
        const permTone = isDark ? '#fdba74' : '#9a3412';
        chunks.push(
          `html[data-agy-composer-restyle] .surface-composer-card{border-radius:${cardRadius}!important;padding:12px 14px 10px!important;gap:8px!important;background:${cardBg}!important;border:1px solid ${cardBorder}!important;box-shadow:${cardShadow}!important;transition:border-color 160ms ease,box-shadow 180ms ease!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card:focus-within{border-color:${cardFocusBorder}!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card>div.relative.w-full{background:transparent!important;border:0!important;box-shadow:none!important;padding:2px 4px!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card [data-lexical-editor="true"]{min-height:42px!important;font-size:14px!important;line-height:22px!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer{min-height:34px!important;padding:2px 0 0!important;gap:8px!important;background:transparent!important;align-items:center!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer>div:nth-child(1)>button[aria-haspopup="menu"]{width:28px!important;height:28px!important;min-width:28px!important;padding:0!important;border-radius:999px!important;border:0!important;background:transparent!important;box-shadow:none!important;color:var(--foreground)!important;transition:background-color 130ms ease,transform 120ms ease!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer>div:nth-child(1)>button[aria-haspopup="menu"]:hover{background:${hoverWash}!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer [data-testid="model-selector-trigger"]{height:28px!important;min-height:28px!important;padding:0 10px!important;border-radius:999px!important;border:0!important;background:transparent!important;box-shadow:none!important;font-size:13px!important;font-weight:500!important;color:var(--foreground)!important;gap:5px!important;transition:background-color 130ms ease,transform 120ms ease!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer [data-testid="model-selector-trigger"]:hover,html[data-agy-composer-restyle] .agy-composer-footer [data-testid="model-selector-trigger"][aria-expanded="true"]{background:${hoverWash}!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer [data-testid="permissions-selector-trigger"]{height:28px!important;min-height:28px!important;padding:0 9px!important;border-radius:999px!important;border:0!important;background:transparent!important;box-shadow:none!important;font-size:12.5px!important;font-weight:500!important;color:${permTone}!important;gap:5px!important;transition:background-color 130ms ease,transform 120ms ease!important}`
          + `html[data-agy-composer-restyle] .agy-composer-footer [data-testid="permissions-selector-trigger"]:hover,html[data-agy-composer-restyle] .agy-composer-footer [data-testid="permissions-selector-trigger"][aria-expanded="true"]{background:${hoverWash}!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card :is([data-testid="send-button"],[data-testid="input-cancel-button"]){width:32px!important;height:32px!important;min-width:32px!important;padding:0!important;border-radius:999px!important;border:0!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;transition:transform 120ms ease,opacity 140ms ease,background-color 140ms ease!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card [data-testid="send-button"]:not(:disabled),html[data-agy-composer-restyle] .surface-composer-card [data-testid="input-cancel-button"]{background:${sendBg}!important;color:${sendFg}!important;box-shadow:0 1px 3px rgba(0,0,0,.18)!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card [data-testid="send-button"]:disabled{background:${sendDisabledBg}!important;color:${sendDisabledFg}!important;box-shadow:none!important}`
          + `html[data-agy-composer-restyle] .surface-composer-card :is([data-testid="send-button"]:not(:disabled),[data-testid="input-cancel-button"]):active{transform:scale(.93)!important}`
          + `html[data-agy-composer-restyle] [data-testid="model-selector-panel"]{border-radius:14px!important}`
          + `html[data-agy-composer-restyle] [data-testid="model-selector-panel"] [role="menuitem"]{border-radius:8px!important}`
        );
      }

      if (opts.logoInk === 'foreground') {
        chunks.push(`html[data-agy-logo-ink="foreground"] [data-testid="home-greeting"] svg{color:var(--foreground)}`);
      } else if (paletteKey !== 'native' || opts.accentTone !== 'follow') {
        chunks.push(`html[data-agy-logo-ink="accent"] [data-testid="home-greeting"] svg{color:var(--agy-accent,var(--primary))}`);
      }

      chunks.push(
        `.agy-smooth-caret{position:fixed;width:2px;border-radius:1px;background:var(--agy-accent,var(--primary,#669DF6));pointer-events:none;z-index:9050;transition:opacity 180ms ease;box-shadow:0 0 6px color-mix(in srgb,var(--agy-accent,var(--primary,#669DF6)) 55%,transparent)}`
      );

      chunks.push(
        `::highlight(agy-ink-1){color:color-mix(in srgb,var(--foreground,currentColor) 20%,transparent)}`
        + `::highlight(agy-ink-2){color:color-mix(in srgb,var(--foreground,currentColor) 38%,transparent)}`
        + `::highlight(agy-ink-3){color:color-mix(in srgb,var(--foreground,currentColor) 58%,transparent)}`
        + `::highlight(agy-ink-4){color:color-mix(in srgb,var(--foreground,currentColor) 78%,transparent)}`
        + `::highlight(agy-ink-5){color:color-mix(in srgb,var(--foreground,currentColor) 94%,transparent)}`
      );

      // Render edge aura on ::after so opacity settling never dims conversation content.
      chunks.push(
        `@keyframes agy-aura-settle{0%{opacity:0.95}65%{opacity:0.65}100%{opacity:0.22}}`
        + `[data-testid="conversation-view"][data-agy-conv-aura]{position:relative}`
        + `[data-testid="conversation-view"][data-agy-conv-aura]::after{content:"";position:absolute;inset:0;pointer-events:none;z-index:20;border-radius:inherit}`
        + `[data-testid="conversation-view"][data-agy-conv-aura="waiting"]::after{box-shadow:inset 0 0 0 1.5px rgba(245,158,11,${(0.55 * ambient + 0.15).toFixed(2)}),inset 0 0 22px rgba(245,158,11,${(0.18 * ambient + 0.04).toFixed(2)});animation:agy-aura-settle 1.3s ease-out 1 forwards}`
        + `[data-testid="conversation-view"][data-agy-conv-aura="error"]::after{box-shadow:inset 0 0 0 1.5px rgba(239,68,68,${(0.6 * ambient + 0.15).toFixed(2)}),inset 0 0 22px rgba(239,68,68,${(0.18 * ambient + 0.04).toFixed(2)});animation:agy-aura-settle 1.3s ease-out 1 forwards}`
        + `[data-testid="conversation-view"][data-agy-conv-aura="done-bg"]::after{box-shadow:inset 0 0 0 1.5px rgba(16,185,129,${(0.55 * ambient + 0.15).toFixed(2)}),inset 0 0 22px rgba(56,189,248,${(0.2 * ambient + 0.04).toFixed(2)});animation:agy-aura-settle 1.5s ease-out 1 forwards}`
      );

      chunks.push(
        `.surface-composer-card[data-agy-rim-active="1"]{background-image:radial-gradient(240px circle at var(--agy-rim-x,-999px) var(--agy-rim-y,-999px),color-mix(in srgb,var(--agy-accent,var(--primary,#669DF6)) ${Math.round(14 * ambient + 4)}%,transparent),transparent 70%)}`
      );

      if (opts.composerBeamGlow) {
        chunks.push(
          `@property --agy-beam-angle{syntax:"<angle>";inherits:false;initial-value:0deg}`
          + `@keyframes agy-composer-beam{to{--agy-beam-angle:1turn}}`
          + `html[data-agy-composer-glow] :is(.surface-composer,.surface-composer-card){position:relative}`
          + `html[data-agy-composer-glow] :is(.surface-composer[data-agy-processing],.surface-composer-card[data-agy-processing],.surface-composer-card:has([data-testid="input-cancel-button"])){border-color:transparent!important}`
          + `html[data-agy-composer-glow] :is(.surface-composer[data-agy-processing],.surface-composer-card[data-agy-processing],.surface-composer-card:has([data-testid="input-cancel-button"]))::before{content:"";position:absolute;inset:-1px;z-index:2;border-radius:inherit;pointer-events:none;background:conic-gradient(from var(--agy-beam-angle) in oklab,#64c798 0deg,#56caca 65deg,#69b8ef 125deg,#a190eb 190deg,#cb97d8 240deg,#82b5e5 300deg,#64c798 360deg);opacity:.36;animation:agy-composer-beam 1.96s linear infinite;--agy-mist:#000,#0009 5px,#0003 12px,transparent 20px;mask:linear-gradient(to right,var(--agy-mist)),linear-gradient(to left,var(--agy-mist)),linear-gradient(to bottom,var(--agy-mist)),linear-gradient(to top,var(--agy-mist))}`
          + `@media(prefers-reduced-motion:reduce){html[data-agy-composer-glow] :is(.surface-composer,.surface-composer-card)::before{animation:none!important}}`
        );
      }

      if (opts.sidebarTitleMarquee) {
        chunks.push(
          `.agy-project-fold-exit{position:absolute;left:0;right:0;pointer-events:none;z-index:1}`
          + `.agy-project-fold-exit>*{position:absolute;left:0;right:0}`
        );
      }

      chunks.push(
        `[data-testid="agy-mascot-stage"]{position:absolute;bottom:100%;left:14px;right:14px;height:52px;pointer-events:none;z-index:12;overflow:visible}`
        + `[data-testid="agy-mascot-stage"] [data-testid="agy-mascot-item"]{pointer-events:auto;position:absolute;bottom:0;cursor:grab;user-select:none;transition:transform 140ms ease}`
        + `[data-testid="agy-mascot-stage"][data-peek="true"]{pointer-events:none!important;z-index:0!important;opacity:0.42!important;transform:translateY(10px) scale(0.88)!important}`
        + `[data-testid="agy-mascot-stage"][data-peek="true"] [data-testid="agy-mascot-item"]{pointer-events:none!important}`
      );

      chunks.push(
        `[data-testid="agy-popover-vial-root"]{display:flex;align-items:stretch;gap:12px;padding:8px}`
        + `.agy-vial-breakdown{display:flex;flex-direction:column;justify-content:space-between;gap:6px;flex:1;min-width:0;font-size:12px}`
        + `.agy-vial-slice{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;border-radius:6px;cursor:default}`
        + `.agy-vial-slice:hover,.agy-vial-slice[data-active="true"]{background:var(--secondary,rgba(128,128,128,0.12))}`
      );

      return chunks.join('\n');
    };

    let wpRootEl = null;
    let wpEchoEl = null;
    let wpImgEl = null;
    let lastMeasuredUrl = '';

    const removeWallpaperDom = () => {
      if (wpRootEl) {
        wpRootEl.remove?.();
        wpRootEl = null;
        wpEchoEl = null;
        wpImgEl = null;
      }
    };

    const syncWallpaperDom = hasWp => {
      if (!hasWp || !doc?.body) {
        removeWallpaperDom();
        return;
      }
      if (!wpRootEl || !wpRootEl.isConnected) {
        wpRootEl = doc.createElement('div');
        wpRootEl.setAttribute?.('data-agy-optics-el', 'wallpaper');
        wpRootEl.setAttribute?.('aria-hidden', 'true');
        wpEchoEl = doc.createElement('img');
        wpEchoEl.setAttribute?.('data-agy-optics-wp-echo', '1');
        wpEchoEl.setAttribute?.('alt', '');
        wpImgEl = doc.createElement('img');
        wpImgEl.setAttribute?.('data-agy-optics-wp-img', '1');
        wpImgEl.setAttribute?.('alt', '');
        const scrimEl = doc.createElement('div');
        scrimEl.setAttribute?.('data-agy-optics-wp-scrim', '1');
        wpRootEl.appendChild(wpEchoEl);
        wpRootEl.appendChild(wpImgEl);
        wpRootEl.appendChild(scrimEl);
        if (typeof doc.body.prepend === 'function') doc.body.prepend(wpRootEl);
        else doc.body.appendChild?.(wpRootEl);
      }
      const nextUrl = liveWallpaperState.dataUrl;
      if (wpEchoEl && wpEchoEl.getAttribute?.('src') !== nextUrl) {
        wpEchoEl.setAttribute?.('src', nextUrl);
        if ('src' in wpEchoEl) wpEchoEl.src = nextUrl;
      }
      if (wpImgEl && wpImgEl.getAttribute?.('src') !== nextUrl) {
        wpImgEl.onload = () => {
          if (disposed || lastMeasuredUrl === nextUrl) return;
          lastMeasuredUrl = nextUrl;
          const natW = wpImgEl.naturalWidth || 0;
          const natH = wpImgEl.naturalHeight || 0;
          const detectedPortrait = natW > 0 && natH > 0 ? natH > natW * 1.05 : liveWallpaperState.portrait;
          let detectedTone = liveWallpaperState.tone;
          if (!detectedTone) {
            try {
              const cv = doc.createElement('canvas');
              if (cv && typeof cv.getContext === 'function') {
                cv.width = 16;
                cv.height = 16;
                const c2d = cv.getContext('2d');
                if (c2d) {
                  c2d.drawImage(wpImgEl, 0, 0, 16, 16);
                  const px = c2d.getImageData(0, 0, 16, 16).data;
                  let lumSum = 0, count = 0;
                  for (let i = 0; i + 3 < px.length; i += 4) {
                    lumSum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
                    count++;
                  }
                  detectedTone = count > 0 && lumSum / count >= 0.52 ? 'light' : 'dark';
                }
              }
            } catch {}
          }
          if (detectedTone !== liveWallpaperState.tone || detectedPortrait !== liveWallpaperState.portrait) {
            setLiveWallpaper({ ...liveWallpaperState, tone: detectedTone || 'dark', portrait: detectedPortrait });
          }
        };
        wpImgEl.setAttribute?.('src', nextUrl);
        if ('src' in wpImgEl) wpImgEl.src = nextUrl;
      }
    };

    let wallpaperHydrated = false;
    const ensureWallpaperHydrated = () => {
      if (wallpaperHydrated || typeof env.request !== 'function') return;
      wallpaperHydrated = true;
      Promise.resolve(env.request('optics.wallpaperGet', {}))
        .then(res => {
          if (disposed || !res) return;
          if (res.hasWallpaper && res.dataUrl && res.dataUrl !== liveWallpaperState.dataUrl) {
            setLiveWallpaper(res);
          }
        })
        .catch(() => {});
    };

    const onLiveWallpaperChanged = () => {
      if (!disposed) syncStylesAndTokens();
    };
    wallpaperListeners.add(onLiveWallpaperChanged);

    // Windows/Linux SSH windows draw native caption buttons in Antigravity's own colors (it reads --shell, which the
    // theme leaves alone), so repaint them to match the theme's top edge and hand Antigravity's colors back once it goes off.
    let captionColors = '';
    const cssVarHex = name => {
      if (!doc?.body || typeof win?.getComputedStyle !== 'function') return '';
      // An unset var would resolve to the inherited text color.
      if (!String(win.getComputedStyle(doc.documentElement).getPropertyValue(name) || '').trim()) return '';
      const probe = doc.createElement('div');
      probe.style.color = `var(${name})`;
      doc.body.appendChild(probe);
      const c = String(win.getComputedStyle(probe).color || '');
      probe.remove();
      const [r, g, b, a = 1] = c.match(/[\d.]+/g)?.map(Number) || [];
      if (b === undefined || a < 1) return '';
      const k = c.startsWith('color(') ? 255 : 1; // a computed color-mix() comes back as color(srgb 0..1 ...)
      return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join('');
    };
    const syncCaptionColors = (vars = computeThemeVars(currentOpts, lastIsDark)) => {
      const native = globalThis.electronNative;
      if (typeof native?.setTitleBarOverlay !== 'function' || native.customWindowControls === true) return;
      // The SSH tab strip sits under the buttons when shown; otherwise the frame, which the theme paints with --sidebar.
      const strip = Boolean(doc?.documentElement?.hasAttribute?.('data-agy-ssh-strip'));
      const next = vars['--secondary-foreground']
        ? { color: vars[strip ? '--secondary' : '--sidebar'], symbolColor: vars['--secondary-foreground'] }
        : null;
      const key = next ? `${next.color}|${next.symbolColor}` : '';
      if (key === captionColors) return; // unchanged, or the theme was never on: leave Antigravity's colors alone
      captionColors = key;
      const colors = next || {
        // Same picks and fallbacks as Antigravity's own overlay sync.
        color: cssVarHex('--shell') || cssVarHex('--sidebar') || (lastIsDark ? '#131313' : '#FFFFFF'),
        symbolColor: cssVarHex('--secondary-foreground') || (lastIsDark ? '#FAFAFA' : '#000000')
      };
      try { void Promise.resolve(native.setTitleBarOverlay(colors)).catch(() => {}); } catch {}
    };

    const syncStylesAndTokens = () => {
      if (!doc) return;
      if (currentOpts.enabled !== false) ensureWallpaperHydrated();
      const hostIsDark = detectDarkMode(doc);
      lastIsDark = hostIsDark;
      lastResolvedPalette = resolvePaletteKey(currentOpts);
      const hasWp = currentOpts.enabled !== false && lastResolvedPalette === 'custom' && Boolean(liveWallpaperState.dataUrl);
      const effectiveIsDark = hasWp ? resolveWallpaperIsDark(hostIsDark) : hostIsDark;
      const themeVars = computeThemeVars(currentOpts, hostIsDark);

      syncWallpaperDom(hasWp);
      setRootAttr('data-agy-optics-palette', currentOpts.enabled === false ? null : lastResolvedPalette);
      setRootAttr('data-agy-optics-wallpaper', hasWp ? '1' : null);
      setRootAttr('data-agy-optics-mode', currentOpts.enabled === false ? null : (effectiveIsDark ? 'dark' : 'light'));
      setRootAttr('data-agy-font-smoothing', currentOpts.enabled !== false && currentOpts.fontSmoothing === false ? 'off' : null);
      setRootAttr('data-agy-composer-glow', currentOpts.enabled !== false && currentOpts.composerBeamGlow && effectiveMotionLevel() !== 'off' ? '1' : null);
      setRootAttr('data-agy-composer-restyle', currentOpts.enabled !== false && currentOpts.composerRestyle ? '1' : null);
      setRootAttr('data-agy-sidebar-compact', currentOpts.enabled !== false && currentOpts.sidebarCompact ? '1' : null);
      if (currentOpts.enabled !== false && lastResolvedPalette !== 'native') {
        const dualBg = DUAL_PALETTES[lastResolvedPalette]?.['--background'];
        globalThis.__agyOpticsPaletteCanvas = dualBg ? [...dualBg] : ['#F3F7FB', '#0C1219'];
      } else {
        delete globalThis.__agyOpticsPaletteCanvas;
      }
      setRootAttr(
        'data-agy-logo-ink',
        currentOpts.enabled !== false && (currentOpts.logoInk === 'foreground' || lastResolvedPalette !== 'native' || currentOpts.accentTone !== 'follow')
          ? (currentOpts.logoInk || 'accent')
          : null
      );

      if (currentOpts.enabled !== false && lastResolvedPalette !== 'native') {
        for (const [k, v] of Object.entries(themeVars)) {
          setRootVar(k, v);
        }
        setRootVar('color-scheme', hasWp ? (effectiveIsDark ? 'dark' : 'light') : null);
      } else {
        for (const k of [...appliedRootVars]) {
          if (k !== '--agy-ambient' && k !== '--agy-radius' && k !== '--agy-card-radius' && k !== '--radius') {
            setRootVar(k, null);
          }
        }
      }

      if (currentOpts.enabled !== false && (currentOpts.cornerStyle === 'sharp' || currentOpts.cornerStyle === 'soft')) {
        const rad = currentOpts.cornerStyle === 'sharp' ? '4px' : '16px';
        setRootVar('--agy-radius', rad);
        setRootVar('--agy-card-radius', rad);
        setRootVar('--radius', rad);
      } else {
        setRootVar('--agy-radius', null);
        setRootVar('--agy-card-radius', null);
        setRootVar('--radius', null);
      }

      const cssText = buildCss(currentOpts, effectiveIsDark, lastResolvedPalette, themeVars);
      if (!cssText) {
        if (styleEl) {
          styleEl.remove?.();
          styleEl = null;
          lastCssText = '';
        }
      } else {
        if (!styleEl && doc.head) {
          styleEl = doc.createElement('style');
          styleEl.dataset = styleEl.dataset || {};
          styleEl.dataset.agyOpticsStyle = '1';
          styleEl.setAttribute?.('data-agy-optics-style', '1');
          styleEl.setAttribute?.('data-agy-optics-el', 'style');
          doc.head.appendChild?.(styleEl);
        }
        if (styleEl && lastCssText !== cssText) {
          styleEl.textContent = cssText;
          lastCssText = cssText;
        }
      }
      syncCaptionColors(themeVars);
    };

    // 2. Sidebar Nav Fold (never hides New Conversation or /powertools)
    let navFoldExpanded = false;
    let navFoldBtn = null;
    const foldedNodes = new Set();

    const clearNavFold = () => {
      for (const el of foldedNodes) {
        el?.removeAttribute?.('data-agy-nav-folded');
      }
      foldedNodes.clear();
      if (navFoldBtn) {
        navFoldBtn.remove?.();
        navFoldBtn = null;
      }
    };

    const syncSidebarNavFold = () => {
      for (const el of foldedNodes) {
        if (el && el.isConnected === false) foldedNodes.delete(el);
      }
      if (!doc || currentOpts.enabled === false || !currentOpts.sidebarNavFold) {
        clearNavFold();
        return;
      }
      const nav = doc.querySelector?.('[data-testid="sidebar-navigation-items"]');
      if (!nav) {
        clearNavFold();
        return;
      }
      const targets = [
        ...(nav.querySelectorAll?.('a[href="/automations"],a[href="/customizations"]') || [])
      ];
      for (const link of targets) {
        const href = link.getAttribute?.('href') || '';
        if (href === '/powertools') continue;
        if (navFoldExpanded) {
          link.removeAttribute?.('data-agy-nav-folded');
        } else {
          link.setAttribute?.('data-agy-nav-folded', 'true');
        }
        foldedNodes.add(link);
      }
      const powertoolsLink = nav.querySelector?.('a[href="/powertools"]');
      if (powertoolsLink) powertoolsLink.removeAttribute?.('data-agy-nav-folded');

      if (targets.length === 0) {
        if (navFoldBtn) { navFoldBtn.remove?.(); navFoldBtn = null; }
        return;
      }
      if (!navFoldBtn || !navFoldBtn.isConnected) {
        navFoldBtn = doc.createElement('button');
        navFoldBtn.type = 'button';
        navFoldBtn.setAttribute?.('data-testid', 'agy-nav-fold-toggle');
        navFoldBtn.setAttribute?.('data-agy-optics-el', 'nav-fold');
        navFoldBtn.addEventListener?.('click', e => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          navFoldExpanded = !navFoldExpanded;
          syncSidebarNavFold();
        }, listenerOpts);
        nav.appendChild?.(navFoldBtn);
      }
      const label = navFoldExpanded ? getUiText('收起', 'Less') : getUiText('更多', 'More');
      if (navFoldBtn.textContent !== label) navFoldBtn.textContent = label;
      navFoldBtn.setAttribute?.('aria-expanded', String(navFoldExpanded));
    };

    // 2b. Hovered sidebar title marquee & virtualized project fold clip transition
    let activeMarqueeTitle = null;
    let activeMarqueeAnim = null;
    let marqueeMeasurement = '';
    const activeProjectFolds = new Map();

    const clearSidebarMarqueeAndFold = () => {
      try { activeMarqueeAnim?.cancel?.(); } catch {}
      activeMarqueeAnim = null;
      activeMarqueeTitle = null;
      marqueeMeasurement = '';
      for (const fold of activeProjectFolds.values()) {
        try { fold.stop(); } catch {}
      }
      activeProjectFolds.clear();
    };

    const handleSidebarPointerOver = event => {
      if (disposed || currentOpts.enabled === false || !currentOpts.sidebarTitleMarquee || isReducedMotion()) return;
      const row = event?.target?.closest?.('.agy-sidebar-row,[data-testid="conversation-row-sidebar"]');
      const title = row?.querySelector?.('span.truncate');
      if (title !== activeMarqueeTitle) {
        try { activeMarqueeAnim?.cancel?.(); } catch {}
        activeMarqueeAnim = null;
        activeMarqueeTitle = title || null;
        marqueeMeasurement = '';
      }
      if (!title || typeof doc?.createRange !== 'function' || typeof title.animate !== 'function') return;
      try {
        const range = doc.createRange();
        range.selectNodeContents(title);
        const overflow = Math.max(0, (range.getBoundingClientRect?.()?.width || 0) - (title.clientWidth || 0));
        const key = `${row.getAttribute?.('data-cascade-id') || ''}/${title.textContent || ''}/${Math.round(overflow)}`;
        if (key === marqueeMeasurement) return;
        marqueeMeasurement = key;
        activeMarqueeAnim?.cancel?.();
        if (overflow < 1) return;
        const fontPx = parseFloat(win?.getComputedStyle?.(title)?.fontSize || '14') || 14;
        const speed = fontPx * 2;
        activeMarqueeAnim = title.animate(
          [{ textIndent: '0px' }, { textIndent: `${-overflow}px` }],
          { delay: 350, duration: (overflow / speed) * 1000, easing: 'cubic-bezier(.49,.6,.7,1)', fill: 'forwards' }
        );
      } catch {}
    };

    const handleSidebarPointerOut = event => {
      if (!activeMarqueeTitle) return;
      const rel = event?.relatedTarget;
      if (rel && activeMarqueeTitle.closest?.('.agy-sidebar-row,[data-testid="conversation-row-sidebar"]')?.contains?.(rel)) return;
      try { activeMarqueeAnim?.cancel?.(); } catch {}
      activeMarqueeAnim = null;
      activeMarqueeTitle = null;
      marqueeMeasurement = '';
    };

    const handleProjectFoldClick = event => {
      if (disposed || currentOpts.enabled === false || !currentOpts.sidebarTitleMarquee || isReducedMotion()) return;
      const header = event?.target?.closest?.('[data-testid="project-header"]');
      if (!header || typeof win?.requestAnimationFrame !== 'function') return;
      const headRow = header.closest?.('[data-index]');
      const list = headRow?.parentElement;
      if (!list) return;
      const wasOpen = header.getAttribute?.('aria-expanded') === 'true';
      const collectChildren = () => {
        const out = [];
        for (let row = headRow.nextElementSibling; row?.hasAttribute?.('data-index'); row = row.nextElementSibling) {
          if (row.querySelector?.('[data-testid="project-header"]') || row.querySelector?.('[data-testid="section-header"]')) break;
          out.push(row);
        }
        return out;
      };
      const before = collectChildren();
      const anchorBottom = headRow.getBoundingClientRect?.()?.bottom || 0;
      const oldTops = before.map(r => (r.getBoundingClientRect?.()?.top || 0) - anchorBottom);
      win.requestAnimationFrame(() => {
        if (disposed || !header.isConnected) return;
        const nowOpen = header.getAttribute?.('aria-expanded') === 'true';
        if (nowOpen === wasOpen) return;
        const opening = !wasOpen;
        activeProjectFolds.get(header)?.stop();
        const rows = opening ? collectChildren().filter(r => !before.includes(r)) : before.filter(r => !r.isConnected);
        if (!rows.length || typeof rows[0]?.animate !== 'function') return;
        const topRef = opening ? (headRow.getBoundingClientRect?.()?.bottom || 0) : anchorBottom;
        const offsets = rows.map(r => opening ? ((r.getBoundingClientRect?.()?.top || 0) - topRef) : oldTops[before.indexOf(r)]);
        let exitLayer = null;
        if (!opening && typeof doc?.createElement === 'function') {
          exitLayer = doc.createElement('div');
          exitLayer.className = 'agy-project-fold-exit';
          exitLayer.setAttribute?.('aria-hidden', 'true');
          exitLayer.setAttribute?.('data-agy-optics-el', 'fold-exit');
          setInlineStyle(exitLayer, 'top', `${(headRow.getBoundingClientRect?.()?.bottom || 0) - (list.getBoundingClientRect?.()?.top || 0)}px`);
          list.appendChild?.(exitLayer);
        }
        const targets = rows.map((r, idx) => {
          if (opening) return r;
          if (!exitLayer || typeof r.cloneNode !== 'function') return null;
          const copy = r.cloneNode(true);
          copy.removeAttribute?.('data-index');
          setInlineStyle(copy, 'transform', 'none');
          setInlineStyle(copy, 'top', `${offsets[idx]}px`);
          exitLayer.appendChild?.(copy);
          return copy;
        }).filter(Boolean);
        if (!targets.length) { exitLayer?.remove?.(); return; }
        const bottoms = targets.map((r, idx) => offsets[idx] + (r.offsetHeight || 28));
        const height = Math.max(1, ...bottoms);
        const initial = Number(wasOpen), end = Number(opening);
        const anims = targets.map((r, idx) => r.animate(
          [initial, end].map(frac => ({ clipPath: `inset(0 0 ${bottoms[idx] - height * frac}px 0)`, opacity: frac })),
          { duration: 280, easing: 'cubic-bezier(.19,1,.22,1)', fill: 'both' }
        ));
        const stop = () => {
          if (anims[0]) anims[0].onfinish = null;
          for (const a of anims) { try { a?.cancel?.(); } catch {} }
          exitLayer?.remove?.();
          activeProjectFolds.delete(header);
        };
        activeProjectFolds.set(header, { stop });
        if (anims[0]) anims[0].onfinish = stop;
      });
    };

    doc?.addEventListener?.('pointerover', handleSidebarPointerOver, listenerOpts);
    doc?.addEventListener?.('pointerout', handleSidebarPointerOut, listenerOpts);
    doc?.addEventListener?.('focusin', handleSidebarPointerOver, listenerOpts);
    doc?.addEventListener?.('focusout', handleSidebarPointerOut, listenerOpts);
    doc?.addEventListener?.('click', handleProjectFoldClick, { ...listenerOpts, capture: true });

    // 3. Studio Placeholder Style (restores originals cleanly)
    const originalPlaceholders = new Map();
    const restorePlaceholders = () => {
      for (const [el, rec] of originalPlaceholders) {
        if (el) {
          for (const [attr, prev] of Object.entries(rec)) {
            if (prev === null) el.removeAttribute?.(attr);
            else el.setAttribute?.(attr, prev);
          }
        }
      }
      originalPlaceholders.clear();
    };

    const syncPlaceholderStyle = () => {
      for (const el of originalPlaceholders.keys()) {
        if (el && el.isConnected === false) originalPlaceholders.delete(el);
      }
      if (!doc || currentOpts.enabled === false || currentOpts.placeholderStyle !== 'studio') {
        restorePlaceholders();
        return;
      }
      const copy = getUiText('描述任务，@ 引用上下文，/ 唤起指令', 'Describe a task, @ for context, / for commands');
      const cards = doc.querySelectorAll?.('.surface-composer-card') || [];
      for (const card of cards) {
        const inputs = card.querySelectorAll?.('[contenteditable="true"],textarea,input') || [];
        for (const el of inputs) {
          const text = String(el.value ?? el.textContent ?? '').trim();
          const attrs = ['data-placeholder', 'aria-placeholder', 'placeholder'];
          const matched = attrs.filter(a => el.hasAttribute?.(a));
          const targetAttrs = matched.length ? matched : (el.hasAttribute?.('contenteditable') ? ['data-placeholder'] : []);
          if (!targetAttrs.length) continue;
          if (!originalPlaceholders.has(el)) {
            const snap = {};
            for (const a of targetAttrs) snap[a] = el.hasAttribute?.(a) ? el.getAttribute?.(a) : null;
            originalPlaceholders.set(el, snap);
          }
          if (!text) {
            for (const a of targetAttrs) {
              if (el.getAttribute?.(a) !== copy) el.setAttribute?.(a, copy);
            }
          }
        }
      }
    };

    // 4. Smooth Caret
    let caretEl = null;
    const caretState = { x: 0, y: 0, tx: 0, ty: 0, h: 18, visible: false, idleMs: 0 };

    const removeCaretEl = () => {
      sleepTask('smooth-caret');
      caretState.visible = false;
      if (caretEl) {
        caretEl.remove?.();
        caretEl = null;
      }
    };

    registerTask('smooth-caret', dt => {
      if (!caretEl || !caretState.visible || currentOpts.enabled === false || !currentOpts.smoothCaret || effectiveMotionLevel() === 'off') {
        if (caretEl?.style) caretEl.style.opacity = '0';
        return false;
      }
      caretState.idleMs += dt;
      const factor = Math.min(1, dt * 0.025);
      caretState.x += (caretState.tx - caretState.x) * factor;
      caretState.y += (caretState.ty - caretState.y) * factor;
      if (caretEl.style) {
        caretEl.style.transform = `translate3d(${caretState.x.toFixed(1)}px, ${caretState.y.toFixed(1)}px, 0)`;
        caretEl.style.height = `${Math.max(12, caretState.h)}px`;
        caretEl.style.opacity = caretState.idleMs >= 600 ? '0' : '1';
      }
      if (caretState.idleMs >= 600) {
        caretState.visible = false;
        return false;
      }
      return true;
    });

    const updateCaretFromSelection = target => {
      if (disposed || currentOpts.enabled === false || !currentOpts.smoothCaret || effectiveMotionLevel() === 'off') return;
      const editable = asElement(target)?.closest?.('.surface-composer-card [contenteditable="true"]');
      if (!editable || !doc?.body) return;
      let rect = null;
      try {
        const sel = win?.getSelection?.() || doc.getSelection?.();
        if (sel && sel.rangeCount > 0) {
          const r = sel.getRangeAt(0);
          rect = r.getBoundingClientRect?.();
        }
      } catch {}
      if (!rect || (rect.width === 0 && rect.height === 0 && rect.left === 0 && rect.top === 0)) {
        const box = editable.getBoundingClientRect?.();
        if (!box) return;
        rect = { left: box.left + 8, top: box.top + 6, height: 18 };
      }
      if (!caretEl) {
        caretEl = doc.createElement('div');
        caretEl.className = 'agy-smooth-caret';
        caretEl.setAttribute?.('data-agy-optics-el', 'smooth-caret');
        caretEl.setAttribute?.('data-testid', 'agy-smooth-caret');
        doc.body.appendChild?.(caretEl);
        caretState.x = rect.left;
        caretState.y = rect.top;
      }
      caretState.tx = rect.left;
      caretState.ty = rect.top;
      caretState.h = rect.height || 18;
      caretState.idleMs = 0;
      caretState.visible = true;
      scheduleWake('smooth-caret');
    };

    if (doc) {
      for (const evt of ['input', 'keyup', 'mouseup', 'focus']) {
        doc.addEventListener?.(evt, e => updateCaretFromSelection(e.target), listenerCaptureOpts);
      }
      doc.addEventListener?.('blur', () => {
        caretState.visible = false;
        if (caretEl?.style) caretEl.style.opacity = '0';
        sleepTask('smooth-caret');
      }, listenerCaptureOpts);
    }

    // 5. Scroll-to-Bottom Smooth Inertial Glide
    let scrollAnim = null;
    const cancelScrollGlide = () => {
      scrollAnim = null;
      sleepTask('scroll-bottom');
    };

    registerTask('scroll-bottom', dt => {
      if (!scrollAnim || !scrollAnim.viewport) return false;
      scrollAnim.elapsed += dt;
      const p = clamp(scrollAnim.elapsed / scrollAnim.duration, 0, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      const target = Math.max(0, (scrollAnim.viewport.scrollHeight || 0) - (scrollAnim.viewport.clientHeight || 0));
      scrollAnim.viewport.scrollTop = scrollAnim.startTop + (target - scrollAnim.startTop) * eased;
      if (p >= 1) {
        scrollAnim = null;
        return false;
      }
      return true;
    });

    if (doc) {
      doc.addEventListener?.('click', event => {
        if (disposed || currentOpts.enabled === false || currentOpts.scrollBottomMotion !== 'smooth' || effectiveMotionLevel() === 'off') return;
        const btn = asElement(event.target)?.closest?.(
          '[data-testid="conversation-view"] button[data-testid*="scroll-bottom"],'
          + '[data-testid="conversation-view"] button[data-testid*="scroll-to-bottom"],'
          + '[data-testid="conversation-view"] button[aria-label*="Scroll to bottom"],'
          + '[data-testid="conversation-view"] button[aria-label*="滚动到底部"],'
          + '[data-testid="conversation-view"] button[aria-label*="捲動到底部"],'
          + '[data-testid="conversation-view"] [data-agy-scroll-bottom]'
        );
        if (!btn) return;
        const view = btn.closest?.('[data-testid="conversation-view"]');
        const viewport = view?.querySelector?.('[data-testid="autoscroll-viewport"]') || view;
        if (!viewport) return;
        const target = Math.max(0, (viewport.scrollHeight || 0) - (viewport.clientHeight || 0));
        const startTop = Number(viewport.scrollTop || 0);
        if (Math.abs(target - startTop) < 1) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        scrollAnim = {
          viewport,
          startTop,
          elapsed: 0,
          duration: 260
        };
        scheduleWake('scroll-bottom');
      }, listenerCaptureOpts);

      for (const cancelEvt of ['wheel', 'touchstart', 'pointerdown']) {
        doc.addEventListener?.(cancelEvt, () => {
          if (scrollAnim) cancelScrollGlide();
        }, listenerCaptureOpts);
      }
      doc.addEventListener?.('keydown', e => {
        if (scrollAnim && ['ArrowUp', 'PageUp', 'Home'].includes(e?.key)) {
          cancelScrollGlide();
        }
      }, listenerCaptureOpts);
    }

    // 6. Stream Ink (5-stage CSS.highlights)
    let trackedTextNodes = new WeakMap(); // Text node -> prev length
    let inkSpans = []; // { range, ageMs }
    let streamStopElapsed = -1;
    let wasStreaming = false;

    const clearStreamInk = () => {
      inkSpans = [];
      trackedTextNodes = new WeakMap();
      streamStopElapsed = -1;
      wasStreaming = false;
      sleepTask('stream-ink');
      const hl = globalThis.CSS?.highlights;
      if (hl && typeof hl.delete === 'function') {
        for (let stage = 1; stage <= 5; stage++) {
          hl.delete(`agy-ink-${stage}`);
        }
      }
    };

    const isSignalStreaming = signal => {
      if (!signal) return false;
      if (typeof signal === 'string') return signal === 'streaming' || signal === 'running';
      if (typeof signal === 'object') {
        if (signal.streaming === true) return true;
        return signal.status === 2 || signal.status === 4;
      }
      return false;
    };

    const flushInkHighlights = dt => {
      const hl = globalThis.CSS?.highlights;
      const HlCtor = globalThis.Highlight;
      if (!hl || typeof HlCtor !== 'function' || currentOpts.enabled === false || !currentOpts.streamInk || effectiveMotionLevel() === 'off') {
        clearStreamInk();
        return false;
      }

      const streamingNow = isSignalStreaming(currentExecSignal);
      if (!streamingNow && streamStopElapsed >= 0 && dt > 0) {
        streamStopElapsed += dt;
      }

      const buckets = [[], [], [], [], []];
      const nextSpans = [];
      for (const item of inkSpans) {
        if (dt > 0) item.ageMs += dt;
        const expiredAfterStop = !streamingNow && streamStopElapsed >= 900;
        if (item.ageMs >= 900 || expiredAfterStop) continue;
        const stageIdx = clamp(Math.floor(item.ageMs / 180), 0, 4);
        buckets[stageIdx].push(item.range);
        nextSpans.push(item);
      }
      inkSpans = nextSpans;

      for (let i = 0; i < 5; i++) {
        const key = `agy-ink-${i + 1}`;
        if (buckets[i].length > 0) {
          hl.set(key, new HlCtor(...buckets[i]));
        } else {
          hl.delete(key);
        }
      }

      return inkSpans.length > 0;
    };

    const collectLatestStreamChunks = () => {
      const hl = globalThis.CSS?.highlights;
      const HlCtor = globalThis.Highlight;
      if (!hl || typeof HlCtor !== 'function' || !doc || typeof doc.createRange !== 'function') return;
      const responses = doc.querySelectorAll?.('[data-testid="agent-response"]') || [];
      const active = responses.length ? responses[responses.length - 1] : null;
      if (!active) return;

      const textNodes = [];
      if (typeof doc.createTreeWalker === 'function') {
        const showText = globalThis.NodeFilter?.SHOW_TEXT ?? 4;
        const walker = doc.createTreeWalker(active, showText);
        let node;
        while ((node = walker.nextNode?.())) textNodes.push(node);
      } else if (Array.isArray(active.textNodes)) {
        textNodes.push(...active.textNodes);
      }

      let added = false;
      for (const node of textNodes) {
        const len = String(node.nodeValue || '').length;
        const prev = trackedTextNodes.has(node) ? trackedTextNodes.get(node) : 0;
        if (len > prev) {
          const range = doc.createRange();
          range.setStart(node, prev);
          range.setEnd(node, len);
          inkSpans.push({ range, ageMs: 0 });
          trackedTextNodes.set(node, len);
          added = true;
        } else if (!trackedTextNodes.has(node)) {
          trackedTextNodes.set(node, len);
        }
      }
      if (added) {
        flushInkHighlights(0);
        scheduleWake('stream-ink');
      }
    };

    registerTask('stream-ink', dt => flushInkHighlights(dt));

    const syncStreamInk = execSignal => {
      if (currentOpts.enabled === false || !currentOpts.streamInk || effectiveMotionLevel() === 'off') {
        clearStreamInk();
        return;
      }
      const streamingNow = isSignalStreaming(execSignal);
      if (streamingNow) {
        wasStreaming = true;
        streamStopElapsed = -1;
        collectLatestStreamChunks();
      } else if (wasStreaming) {
        wasStreaming = false;
        streamStopElapsed = 0;
        if (inkSpans.length > 0) scheduleWake('stream-ink');
      }
    };

    // 7. Conversation Semantic Edge Aura (3-state: waiting | error | done-bg)
    let lastAuraState = '';
    let seenActiveWhileHidden = false;

    const resolveAuraState = execSignal => {
      if (currentOpts.enabled === false || !currentOpts.convAura) return '';
      if (!execSignal) return '';
      if (typeof execSignal === 'string') {
        return ['waiting', 'error', 'done-bg'].includes(execSignal) ? execSignal : '';
      }
      if (typeof execSignal === 'object') {
        if (['waiting', 'error', 'done-bg'].includes(execSignal.aura)) return execSignal.aura;
        if (['waiting', 'error', 'done-bg'].includes(execSignal.state)) return execSignal.state;
        if (execSignal.live?.waiting || execSignal.waiting || execSignal.status === 9) return 'waiting';
        if (execSignal.live?.errorText || execSignal.live?.genError || execSignal.error || execSignal.status === 3 || execSignal.live?.lastCase === 'errorMessage') {
          return 'error';
        }
        if (execSignal.doneBackground || execSignal.completedBackground || (execSignal.status === 1 && execSignal.background)) {
          return 'done-bg';
        }
        if (execSignal.status === 2 || execSignal.status === 4) {
          if (isWindowHidden()) seenActiveWhileHidden = true;
          return '';
        }
        if (execSignal.status === 1 && seenActiveWhileHidden) {
          seenActiveWhileHidden = false;
          return 'done-bg';
        }
      }
      return '';
    };

    const syncConvAura = execSignal => {
      if (!doc) return;
      const view = doc.querySelector?.('[data-testid="conversation-view"]');
      const nextAura = resolveAuraState(execSignal);
      lastAuraState = nextAura;
      if (!view) return;
      if (!nextAura) {
        view.removeAttribute?.('data-agy-conv-aura');
      } else if (view.getAttribute?.('data-agy-conv-aura') !== nextAura) {
        view.setAttribute?.('data-agy-conv-aura', nextAura);
      }
    };

    // 8. Prism Rim Highlight (pointer-proximity on .surface-composer-card) & Composer Y-shift cache sync
    let activeRimCard = null;
    let activeRimRect = null;
    let lastComposerTop = null;
    let rimPending = false;
    let lastRimEvent = null;

    const clearPrismRim = () => {
      rimPending = false;
      lastRimEvent = null;
      activeRimRect = null;
      if (activeRimCard) {
        activeRimCard.removeAttribute?.('data-agy-rim-active');
        activeRimCard.style?.removeProperty?.('--agy-rim-x');
        activeRimCard.style?.removeProperty?.('--agy-rim-y');
        activeRimCard = null;
      }
    };

    const applyPrismRimPoint = () => {
      rimPending = false;
      if (disposed || currentOpts.enabled === false || !currentOpts.prismRim || effectiveMotionLevel() === 'off' || !lastRimEvent) {
        clearPrismRim();
        return;
      }
      const ev = lastRimEvent;
      const card = asElement(ev.target)?.closest?.('.surface-composer-card');
      if (!card) {
        clearPrismRim();
        return;
      }
      if (activeRimCard !== card) {
        if (activeRimCard) activeRimCard.removeAttribute?.('data-agy-rim-active');
        activeRimCard = card;
        activeRimRect = null;
      }
      const rect = activeRimRect || card.getBoundingClientRect?.();
      if (!rect) return;
      activeRimRect = rect;
      lastComposerTop = rect.top;
      const x = Math.round((ev.clientX ?? 0) - rect.left);
      const y = Math.round((ev.clientY ?? 0) - rect.top);
      card.setAttribute?.('data-agy-rim-active', '1');
      card.style?.setProperty?.('--agy-rim-x', `${x}px`);
      card.style?.setProperty?.('--agy-rim-y', `${y}px`);
    };

    const invalidateComposerVerticalGeometry = () => {
      activeRimRect = null;
      const card = activeRimCard?.isConnected ? activeRimCard : doc?.querySelector?.('.surface-composer-card');
      if (!card) {
        lastComposerTop = null;
        return;
      }
      const nextRect = card.getBoundingClientRect?.();
      if (!nextRect) return;
      const dy = lastComposerTop == null ? 0 : nextRect.top - lastComposerTop;
      lastComposerTop = nextRect.top;
      if (Math.abs(dy) >= 0.5) {
        if (caretEl && caretState.visible) {
          caretState.y += dy;
          caretState.ty += dy;
          if (caretEl.style) {
            caretEl.style.transform = `translate3d(${caretState.x.toFixed(1)}px, ${caretState.y.toFixed(1)}px, 0)`;
          }
        }
        if (activeRimCard === card && lastRimEvent) {
          activeRimRect = nextRect;
          applyPrismRimPoint();
        }
      }
    };

    if (doc) {
      doc.addEventListener?.('pointermove', event => {
        if (disposed || currentOpts.enabled === false || !currentOpts.prismRim || effectiveMotionLevel() === 'off') return;
        if (!asElement(event.target)?.closest?.('.surface-composer-card')) {
          if (activeRimCard) clearPrismRim();
          return;
        }
        lastRimEvent = { clientX: event.clientX, clientY: event.clientY, target: event.target };
        if (!rimPending) {
          rimPending = true;
          queueMicrotask(applyPrismRimPoint);
        }
      }, listenerOpts);
      doc.addEventListener?.('pointerleave', clearPrismRim, listenerOpts);
    }

    // 9. Home Screen Character Dot-Matrix Ripple
    let homeCanvas = null;
    let homeWaves = [];

    const isConversationPath = () => /^\/c\//.test(String(globalThis.location?.pathname || ''));

    const reclaimCanvas = canvas => {
      if (!canvas) return;
      canvas.width = 0;
      canvas.height = 0;
    };

    const unmountHomeRipple = () => {
      homeWaves = [];
      sleepTask('home-ripple');
      if (homeCanvas) {
        reclaimCanvas(homeCanvas);
        homeCanvas.remove?.();
        homeCanvas = null;
      }
    };

    const drawHomeRipple = dt => {
      if (!homeCanvas || !homeCanvas.isConnected) return false;
      const rect = homeCanvas.parentElement?.getBoundingClientRect?.() || { width: 800, height: 600, left: 0, top: 0 };
      const w = Math.max(1, Math.round(rect.width || 800));
      const h = Math.max(1, Math.round(rect.height || 600));
      if (homeCanvas.width !== w || homeCanvas.height !== h) {
        homeCanvas.width = w;
        homeCanvas.height = h;
      }
      const ctx = homeCanvas.getContext?.('2d');
      if (ctx) {
        ctx.clearRect(0, 0, w, h);
        ctx.font = '12px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
      }

      const active = [];
      for (const wave of homeWaves) {
        wave.elapsedMs += dt;
        if (wave.elapsedMs >= 1200) continue;
        active.push(wave);
        if (!ctx) continue;
        const p = wave.elapsedMs / 1200;
        const radius = 12 + p * 260;
        const alpha = (1 - p) * 0.55;
        ctx.fillStyle = `rgba(102, 157, 246, ${alpha.toFixed(3)})`;
        const steps = 28;
        for (let i = 0; i < steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          const x = wave.x - rect.left + Math.cos(angle) * radius;
          const y = wave.y - rect.top + Math.sin(angle) * radius;
          const ch = RIPPLE_CHARS[(i + Math.floor(p * 12)) % RIPPLE_CHARS.length];
          ctx.fillText(ch, x, y);
        }
      }
      homeWaves = active;
      if (homeWaves.length === 0) {
        if (ctx) ctx.clearRect(0, 0, w, h);
        reclaimCanvas(homeCanvas);
        return false;
      }
      return true;
    };

    registerTask('home-ripple', dt => {
      if (!homeCanvas || currentOpts.enabled === false || !currentOpts.homeRipple || effectiveMotionLevel() === 'off' || isConversationPath()) {
        unmountHomeRipple();
        return false;
      }
      return drawHomeRipple(dt);
    });

    const syncHomeRipple = () => {
      if (!doc || currentOpts.enabled === false || !currentOpts.homeRipple || effectiveMotionLevel() === 'off' || isConversationPath()) {
        unmountHomeRipple();
        return;
      }
      const greeting = doc.querySelector?.('[data-testid="home-greeting"]');
      if (!greeting) {
        unmountHomeRipple();
        return;
      }
      const host = greeting.parentElement || doc.body;
      if (!host) return;
      if (!homeCanvas || !homeCanvas.isConnected) {
        homeCanvas = doc.createElement('canvas');
        homeCanvas.setAttribute?.('data-testid', 'agy-home-ripple-canvas');
        homeCanvas.setAttribute?.('data-agy-optics-el', 'home-ripple');
        homeCanvas.setAttribute?.('aria-hidden', 'true');
        if (homeCanvas.style) {
          homeCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0';
        }
        reclaimCanvas(homeCanvas);
        if (typeof host.insertBefore === 'function' && greeting.parentElement === host) {
          host.insertBefore(homeCanvas, greeting);
        } else {
          host.appendChild?.(homeCanvas);
        }
      }
    };

    if (doc) {
      doc.addEventListener?.('click', event => {
        if (disposed || !homeCanvas || currentOpts.enabled === false || !currentOpts.homeRipple || effectiveMotionLevel() === 'off' || isConversationPath()) return;
        if (asElement(event.target)?.closest?.('button,a,input,textarea,[contenteditable],[role="button"],.surface-composer-card')) return;
        homeWaves.push({ x: Number(event.clientX ?? 200), y: Number(event.clientY ?? 200), elapsedMs: 0 });
        scheduleWake('home-ripple');
      }, listenerOpts);
    }

    // 11. Trigger Vial Replacement in [data-testid="agy-context-ring-trigger"]
    const replacedTriggerButtons = new Set();

    const restoreTriggerVials = () => {
      for (const btn of replacedTriggerButtons) {
        const custom = btn.querySelector?.('[data-testid="agy-trigger-vial-svg"]');
        custom?.remove?.();
        const orig = btn.querySelector?.('[data-agy-vial-orig="1"]');
        if (orig) {
          orig.removeAttribute?.('data-agy-vial-orig');
          setInlineStyle(orig, 'display', null);
        }
      }
      replacedTriggerButtons.clear();
    };

    const syncTriggerVial = () => {
      for (const btn of replacedTriggerButtons) {
        if (btn && btn.isConnected === false) replacedTriggerButtons.delete(btn);
      }
      if (!doc || currentOpts.enabled === false || currentOpts.contextStyle !== 'vial') {
        restoreTriggerVials();
        return;
      }
      const triggers = doc.querySelectorAll?.('[data-testid="agy-context-ring-trigger"]') || [];
      if (!triggers.length) return;
      const st = typeof env.state === 'function' ? env.state() : null;
      const pct = Number(st?.contextWindow?.usedPercent ?? 0);
      const streaming = isSignalStreaming(currentExecSignal);
      for (const trigger of triggers) {
        const nativeSvg = trigger.querySelector?.('svg:not([data-testid="agy-trigger-vial-svg"])');
        if (nativeSvg) {
          nativeSvg.setAttribute?.('data-agy-vial-orig', '1');
          setInlineStyle(nativeSvg, 'display', 'none');
        }
        const existing = trigger.querySelector?.('[data-testid="agy-trigger-vial-svg"]');
        const desc = renderTriggerVialSvg({ percent: pct, streaming });
        const node = desc.toNode(doc);
        if (node) {
          if (existing) existing.replaceWith?.(node);
          else trigger.insertBefore?.(node, trigger.firstChild || null) ?? trigger.appendChild?.(node);
        }
        replacedTriggerButtons.add(trigger);
      }
    };

    // 12. Mountable 96x200 Popover Vial Widget
    const mountedPopovers = new Set();
    let popoverSeq = 0;

    function mountPopoverVial(containerEl, initialProps = {}) {
      const taskId = `popover-vial-${++popoverSeq}`;
      let handle = null;
      handle = createStandalonePopoverVial(containerEl, initialProps, {
        uiText: getUiText,
        onInsertText: text => env.onInsertText?.(text),
        wake: () => scheduleWake(taskId),
        onUnmount: () => {
          sleepTask(taskId);
          tasks.delete(taskId);
          if (handle) mountedPopovers.delete(handle);
        }
      });
      if (!handle) return null;
      registerTask(taskId, dt => {
        const res = handle.stepAndDraw(dt);
        return !res.sleeping;
      });
      if (!handle.physics.getState().sleeping) scheduleWake(taskId);
      mountedPopovers.add(handle);
      return handle;
    }

    // 13. Interactive Pixel Companions (mascotMode: 'off' | 'crab' | 'cat' | 'pack')
    let mascotStage = null;
    let mascotCanvas = null;
    let mascotState = {
      mode: 'off',
      companions: [],
      peek: false,
      aurora: false,
      auroraRemainingMs: 0,
      sleeping: true,
      idleMs: 0
    };
    const mascotNodes = new Map();

    const ROSTER_BY_MODE = {
      crab: [{ id: 'clawd', kind: 'crab', label: 'Clawd', color: '#F97316', x: 24 }],
      cat: [{ id: 'mystic-cat', kind: 'cat', label: 'Mystic Cat', color: '#A855F7', x: 24 }],
      pack: [
        { id: 'clawd', kind: 'crab', label: 'Clawd', color: '#F97316', x: 16 },
        { id: 'mystic-cat', kind: 'cat', label: 'Mystic Cat', color: '#A855F7', x: 52 },
        { id: 'mini-crab-1', kind: 'mini-crab', label: 'Mini Crab 1', color: '#FB923C', x: 88 },
        { id: 'mini-crab-2', kind: 'mini-crab', label: 'Mini Crab 2', color: '#FDBA74', x: 118 },
        { id: 'mini-crab-3', kind: 'mini-crab', label: 'Mini Crab 3', color: '#EA580C', x: 148 }
      ]
    };

    const createPixelCompanionSvg = (kind, color) => {
      const svg = createSvgEl(doc, 'svg', {
        width: kind === 'mini-crab' ? 20 : 26,
        height: kind === 'mini-crab' ? 18 : 22,
        viewBox: '0 0 12 10',
        'shape-rendering': 'crispEdges',
        'aria-hidden': 'true'
      });
      const pixels = kind === 'cat'
        ? [
          [2, 1, 1, 2], [9, 1, 1, 2],
          [2, 3, 8, 5],
          [4, 5, 1, 1, '#FEF08A'], [7, 5, 1, 1, '#FEF08A'],
          [3, 8, 2, 2], [7, 8, 2, 2]
        ]
        : [
          [1, 2, 2, 2], [9, 2, 2, 2],
          [3, 3, 6, 4],
          [4, 4, 1, 1, '#0E0E11'], [7, 4, 1, 1, '#0E0E11'],
          [2, 7, 2, 2], [5, 7, 2, 2], [8, 7, 2, 2]
        ];
      for (const p of pixels) {
        svg.appendChild?.(createSvgEl(doc, 'rect', {
          x: p[0], y: p[1], width: p[2], height: p[3], fill: p[4] || color
        }));
      }
      return svg;
    };

    const checkPeekConflict = () => {
      if (!doc) return false;
      const hits = doc.querySelectorAll?.('.agy-goal-bar, [role="listbox"], [role="dialog"], [role="menu"]') || [];
      for (const el of hits) {
        if (el.getAttribute?.('aria-hidden') === 'true') continue;
        if (el.style?.display === 'none' || el.style?.getPropertyValue?.('display') === 'none') continue;
        return true;
      }
      return false;
    };

    const applyMascotDomState = () => {
      if (!mascotStage) return;
      mascotStage.setAttribute?.('data-mode', mascotState.mode);
      mascotStage.setAttribute?.('data-peek', mascotState.peek ? 'true' : 'false');
      mascotStage.setAttribute?.('data-aurora', mascotState.aurora ? 'true' : 'false');
      mascotStage.setAttribute?.('data-sleeping', mascotState.sleeping ? 'true' : 'false');

      for (const comp of mascotState.companions) {
        const el = mascotNodes.get(comp.id);
        if (!el) continue;
        el.setAttribute?.('data-stack-index', String(comp.stackIndex));
        if (comp.stackedOnId) el.setAttribute?.('data-stacked-on', comp.stackedOnId);
        else el.removeAttribute?.('data-stacked-on');
        if (el.style) {
          const yOffset = -comp.stackIndex * 18;
          el.style.left = `${Math.round(comp.x)}px`;
          el.style.transform = `translateY(${yOffset}px)`;
          el.style.zIndex = String(10 + comp.stackIndex);
        }
      }
    };

    const wakeMascot = () => {
      mascotState.idleMs = 0;
      mascotState.sleeping = false;
      applyMascotDomState();
      scheduleWake('mascot');
    };

    const evaluateStackAndAurora = () => {
      const n = mascotState.companions.length;
      if (n <= 0) return;
      const maxStack = mascotState.companions.reduce((m, c) => Math.max(m, c.stackIndex + 1), 1);
      const anyPetted = mascotState.companions.some(c => c.pets >= 3);
      if ((n >= 2 && maxStack >= Math.min(5, n)) || anyPetted) {
        mascotState.aurora = true;
        mascotState.auroraRemainingMs = 1800;
        wakeMascot();
      }
    };

    const stackCompanion = (sourceId, targetId) => {
      const src = mascotState.companions.find(c => c.id === sourceId);
      const dst = mascotState.companions.find(c => c.id === targetId);
      if (!src || !dst || src === dst) return false;
      const towerItems = mascotState.companions.filter(c => c.x === dst.x || c.id === dst.id || c.stackedOnId === dst.id);
      const nextIdx = Math.min(4, towerItems.reduce((m, c) => Math.max(m, c.stackIndex + 1), 1));
      src.x = dst.x;
      src.stackIndex = nextIdx;
      src.stackedOnId = dst.id;
      wakeMascot();
      evaluateStackAndAurora();
      applyMascotDomState();
      return true;
    };

    const petCompanion = id => {
      const comp = mascotState.companions.find(c => c.id === id);
      if (!comp) return;
      comp.pets += 1;
      wakeMascot();
      evaluateStackAndAurora();
      applyMascotDomState();
    };

    let mascotHostCard = null;
    let mascotHostPrevPos = null;
    const mascotDragCleanups = new Set();

    const unmountMascot = () => {
      for (const cleanup of mascotDragCleanups) {
        try { cleanup(); } catch {}
      }
      mascotDragCleanups.clear();
      sleepTask('mascot');
      if (mascotCanvas) {
        reclaimCanvas(mascotCanvas);
        mascotCanvas = null;
      }
      mascotNodes.clear();
      if (mascotStage) {
        mascotStage.remove?.();
        mascotStage = null;
      }
      if (mascotHostCard) {
        setInlineStyle(mascotHostCard, 'position', mascotHostPrevPos);
        mascotHostCard = null;
        mascotHostPrevPos = null;
      }
      mascotState = {
        mode: 'off',
        companions: [],
        peek: false,
        aurora: false,
        auroraRemainingMs: 0,
        sleeping: true,
        idleMs: 0
      };
    };

    registerTask('mascot', dt => {
      if (!mascotStage || mascotState.mode === 'off' || currentOpts.enabled === false) {
        unmountMascot();
        return false;
      }
      mascotState.idleMs += dt;
      if (mascotState.aurora) {
        mascotState.auroraRemainingMs = Math.max(0, mascotState.auroraRemainingMs - dt);
        if (mascotState.auroraRemainingMs <= 0) {
          mascotState.aurora = false;
        }
      }
      const ctx = mascotCanvas?.getContext?.('2d');
      if (ctx && mascotCanvas) {
        if (mascotCanvas.width !== 240 || mascotCanvas.height !== 56) {
          mascotCanvas.width = 240;
          mascotCanvas.height = 56;
        }
        ctx.clearRect(0, 0, 240, 56);
        if (mascotState.aurora) {
          const hue = Math.round(((1800 - mascotState.auroraRemainingMs) * 0.25) % 360);
          ctx.fillStyle = `hsla(${hue}, 90%, 62%, 0.25)`;
          ctx.fillRect(0, 0, 240, 56);
        }
      }
      if (!mascotState.aurora && mascotState.idleMs >= 2000) {
        mascotState.sleeping = true;
        applyMascotDomState();
        if (mascotCanvas) reclaimCanvas(mascotCanvas);
        return false;
      }
      applyMascotDomState();
      return true;
    });

    const syncMascots = () => {
      const mode = currentOpts.enabled === false ? 'off' : (currentOpts.mascotMode || 'off');
      if (!doc || !ROSTER_BY_MODE[mode]) {
        unmountMascot();
        return;
      }
      const card = [...(doc.querySelectorAll?.('.surface-composer-card') || [])]
        .find(el => el.querySelector?.('[data-testid="model-selector-trigger"]'))
        || doc.querySelector?.('.surface-composer-card');
      if (!card) {
        unmountMascot();
        return;
      }

      if (!mascotStage || !mascotStage.isConnected || mascotStage.parentElement !== card || mascotState.mode !== mode) {
        unmountMascot();
        mascotState.mode = mode;
        mascotState.companions = ROSTER_BY_MODE[mode].map(item => ({
          ...item,
          stackIndex: 0,
          stackedOnId: '',
          pets: 0
        }));
        mascotState.peek = checkPeekConflict();
        mascotState.idleMs = 0;
        mascotState.sleeping = false;

        mascotStage = doc.createElement('div');
        mascotStage.setAttribute?.('data-testid', 'agy-mascot-stage');
        mascotStage.setAttribute?.('data-agy-optics-el', 'mascot-stage');

        mascotCanvas = doc.createElement('canvas');
        mascotCanvas.setAttribute?.('data-testid', 'agy-mascot-canvas');
        mascotCanvas.setAttribute?.('aria-hidden', 'true');
        if (mascotCanvas.style) {
          mascotCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
        }
        mascotStage.appendChild?.(mascotCanvas);

        for (const comp of mascotState.companions) {
          const itemEl = doc.createElement('div');
          itemEl.setAttribute?.('data-testid', 'agy-mascot-item');
          itemEl.setAttribute?.('data-mascot-id', comp.id);
          itemEl.setAttribute?.('data-mascot-kind', comp.kind);
          itemEl.setAttribute?.('title', comp.label);
          itemEl.appendChild?.(createPixelCompanionSvg(comp.kind, comp.color));

          let dragActive = false;
          let dragStartX = 0;
          let origX = comp.x;
          let moved = false;
          let suppressNextClick = false;
          let activePointerId = null;

          const dragHost = (win && typeof win.addEventListener === 'function' && typeof win.removeEventListener === 'function')
            ? win
            : doc;

          const finishDrag = (e, cancelled = false) => {
            if (!dragActive) return;
            if (activePointerId != null && e?.pointerId != null && e.pointerId !== activePointerId) return;
            dragActive = false;
            const pid = activePointerId;
            activePointerId = null;
            dragHost?.removeEventListener?.('pointermove', onDragMove, true);
            dragHost?.removeEventListener?.('pointerup', onDragUp, true);
            dragHost?.removeEventListener?.('pointercancel', onDragCancel, true);
            mascotDragCleanups.delete(cleanupDrag);
            if (pid != null) {
              try { itemEl.releasePointerCapture?.(pid); } catch {}
            }
            if (cancelled) {
              applyMascotDomState();
              return;
            }
            if (!moved) {
              suppressNextClick = false;
              return;
            }
            suppressNextClick = true;
            safeTimeout(() => { suppressNextClick = false; }, 0);
            const target = mascotState.companions.find(other =>
              other.id !== comp.id && Math.abs(other.x - comp.x) <= 28
            );
            if (target) stackCompanion(comp.id, target.id);
            else applyMascotDomState();
          };

          const onDragMove = e => {
            if (!dragActive) return;
            if (activePointerId != null && e?.pointerId != null && e.pointerId !== activePointerId) return;
            const dx = Number(e.clientX ?? dragStartX) - dragStartX;
            if (!moved && Math.abs(dx) <= 3) return;
            moved = true;
            comp.stackIndex = 0;
            comp.stackedOnId = '';
            comp.x = clamp(origX + dx, 0, 260);
            wakeMascot();
          };

          const onDragUp = e => finishDrag(e, false);
          const onDragCancel = e => finishDrag(e, true);
          const cleanupDrag = () => finishDrag(null, true);

          itemEl.addEventListener?.('pointerdown', e => {
            if (dragActive || (e.button != null && e.button !== 0) || e.isPrimary === false) return;
            dragActive = true;
            moved = false;
            suppressNextClick = false;
            activePointerId = e?.pointerId ?? null;
            dragStartX = Number(e.clientX ?? 0);
            origX = comp.x;
            if (activePointerId != null) {
              try { itemEl.setPointerCapture?.(activePointerId); } catch {}
            }
            dragHost?.addEventListener?.('pointermove', onDragMove, true);
            dragHost?.addEventListener?.('pointerup', onDragUp, true);
            dragHost?.addEventListener?.('pointercancel', onDragCancel, true);
            mascotDragCleanups.add(cleanupDrag);
            wakeMascot();
          });
          itemEl.addEventListener?.('click', () => {
            if (suppressNextClick) {
              suppressNextClick = false;
              return;
            }
            petCompanion(comp.id);
          });

          mascotNodes.set(comp.id, itemEl);
          mascotStage.appendChild?.(itemEl);
        }

        const prevPos = card.style?.getPropertyValue?.('position') ?? card.style?.position ?? '';
        if (card.style && (!prevPos || prevPos === 'static')) {
          mascotHostCard = card;
          mascotHostPrevPos = prevPos || null;
          setInlineStyle(card, 'position', 'relative');
        }
        card.appendChild?.(mascotStage);
        applyMascotDomState();
        scheduleWake('mascot');
      } else {
        mascotState.peek = checkPeekConflict();
        applyMascotDomState();
      }
    };

    // 14. Global Lifecycle Listeners & MutationObserver
    let rescanTimer = null;
    const scheduleRescan = () => {
      if (disposed || rescanTimer != null) return;
      rescanTimer = safeTimeout(() => {
        rescanTimer = null;
        if (disposed) return;
        syncSidebarNavFold();
        syncPlaceholderStyle();
        syncHomeRipple();
        syncTriggerVial();
        syncMascots();
      }, 24);
    };

    let observer = null;
    let attrObserver = null;
    if (doc?.body && typeof MutationObserver === 'function') {
      observer = new MutationObserver(records => {
        if (disposed) return;
        let conflictOrLayoutChanged = false;
        let textChanged = false;

        for (const rec of records) {
          if (rec.type === 'attributes') continue;
          if (rec.type === 'characterData') {
            const targetEl = asElement(rec.target);
            if (!targetEl?.closest?.('[data-agy-optics-el]')) textChanged = true;
          } else {
            const targetEl = asElement(rec.target);
            if (targetEl?.closest?.('[data-agy-optics-el]')) continue;
            conflictOrLayoutChanged = true;
          }
        }
        if ((textChanged || conflictOrLayoutChanged) && currentOpts.streamInk && isSignalStreaming(currentExecSignal)) {
          collectLatestStreamChunks();
        }
        if (conflictOrLayoutChanged) {
          invalidateComposerVerticalGeometry();
          if (mascotStage) {
            mascotState.peek = checkPeekConflict();
            applyMascotDomState();
          }
          scheduleRescan();
        }
      });
      observer.observe(doc.body, { childList: true, subtree: true, characterData: true });

      attrObserver = new MutationObserver(records => {
        if (disposed) return;
        let themeClassChanged = false;
        let stripChanged = false;

        for (const rec of records) {
          if (rec.type !== 'attributes') continue;
          if (rec.target !== doc.body && rec.target !== doc.documentElement) continue;
          if (rec.attributeName === 'class') themeClassChanged = true;
          if (rec.attributeName === 'data-agy-ssh-strip') stripChanged = true;
        }
        if (themeClassChanged) syncStylesAndTokens();
        else if (stripChanged) syncCaptionColors();
      });
      attrObserver.observe(doc.body, { attributes: true, subtree: false, attributeFilter: ['class'] });
      if (doc.documentElement && doc.documentElement !== doc.body) {
        attrObserver.observe(doc.documentElement, { attributes: true, subtree: false, attributeFilter: ['class', 'data-agy-ssh-strip'] });
      }
    }

    const handleVisibility = () => {
      if (disposed) return;
      if (isWindowHidden()) {
        stopLoop();
        if (mascotStage) {
          mascotState.sleeping = true;
          applyMascotDomState();
        }
      } else {
        if (hasActiveTasks()) scheduleWake(tasks.keys().next().value);
      }
    };

    doc?.addEventListener?.('visibilitychange', handleVisibility, listenerOpts);
    win?.addEventListener?.('blur', () => { winBlurred = true; handleVisibility(); }, listenerOpts);
    win?.addEventListener?.('focus', () => { winBlurred = false; handleVisibility(); }, listenerOpts);
    win?.addEventListener?.('popstate', () => syncHomeRipple(), listenerOpts);
    win?.addEventListener?.('resize', invalidateComposerVerticalGeometry, listenerOpts);
    doc?.addEventListener?.('scroll', invalidateComposerVerticalGeometry, listenerCaptureOpts);

    // Core public sync & dispose
    function sync(nextOptions, execSignal) {
      if (disposed) return;
      const baseOpts = nextOptions === undefined
        ? (typeof env.options === 'function' ? env.options() : currentOpts)
        : nextOptions;
      currentOpts = { ...DEFAULT_OPTS, ...(baseOpts || {}) };
      if (execSignal !== undefined) {
        currentExecSignal = execSignal;
      }

      syncStylesAndTokens();
      syncSidebarNavFold();
      syncPlaceholderStyle();
      syncStreamInk(currentExecSignal);
      syncConvAura(currentExecSignal);
      syncHomeRipple();
      syncTriggerVial();
      syncMascots();

      if (currentOpts.enabled === false || !currentOpts.sidebarTitleMarquee) {
        clearSidebarMarqueeAndFold();
      }
      if (currentOpts.enabled === false || !currentOpts.smoothCaret || effectiveMotionLevel() === 'off') {
        removeCaretEl();
      }
      if (currentOpts.enabled === false || !currentOpts.prismRim || effectiveMotionLevel() === 'off') {
        clearPrismRim();
      }
      if (currentOpts.enabled === false || currentOpts.scrollBottomMotion !== 'smooth' || effectiveMotionLevel() === 'off') {
        cancelScrollGlide();
      }
    }

    function getThemeVars() {
      return computeThemeVars(currentOpts, detectDarkMode(doc));
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      for (const id of activeTimers) clearTimeout(id);
      activeTimers.clear();
      observer?.disconnect();
      observer = null;
      attrObserver?.disconnect();
      attrObserver = null;
      ac?.abort();

      clearStreamInk();
      removeCaretEl();
      cancelScrollGlide();
      clearPrismRim();
      unmountHomeRipple();
      unmountMascot();
      clearNavFold();
      clearSidebarMarqueeAndFold();
      removeWallpaperDom();
      wallpaperListeners.delete(onLiveWallpaperChanged);
      delete globalThis.__agyOpticsPaletteCanvas;
      restorePlaceholders();
      restoreTriggerVials();

      for (const p of [...mountedPopovers]) {
        p.unmount();
      }
      mountedPopovers.clear();

      if (doc) {
        const view = doc.querySelector?.('[data-testid="conversation-view"]');
        view?.removeAttribute?.('data-agy-conv-aura');
        for (const attr of [...appliedRootAttrs]) {
          doc.documentElement?.removeAttribute?.(attr);
        }
        appliedRootAttrs.clear();
        for (const v of [...appliedRootVars]) setRootVar(v, null);
        syncCaptionColors({});
      }
      if (styleEl) {
        styleEl.remove?.();
        styleEl = null;
      }
      lastCssText = '';
      tasks.clear();
    }

    // Run initial sync cleanly
    sync(currentOpts, currentExecSignal);

    return {
      sync,
      dispose,
      getThemeVars,
      createVialPhysics,
      renderTriggerVialSvg,
      mountPopoverVial,
      stackCompanion,
      petCompanion,
      getDebugState: () => ({
        disposed,
        isDark: lastIsDark,
        resolvedPalette: lastResolvedPalette,
        auraState: lastAuraState,
        activeTaskCount: [...tasks.values()].filter(t => t.active).length,
        rafActive: rafId != null,
        mascot: {
          mode: mascotState.mode,
          peek: mascotState.peek,
          aurora: mascotState.aurora,
          sleeping: mascotState.sleeping,
          count: mascotState.companions.length,
          maxStack: mascotState.companions.reduce((m, c) => Math.max(m, c.stackIndex + 1), 0)
        },
        homeRippleMounted: Boolean(homeCanvas && homeCanvas.isConnected),
        inkSpanCount: inkSpans.length
      })
    };
  }

  createOptics.createVialPhysics = createVialPhysics;
  createOptics.renderTriggerVialSvg = renderTriggerVialSvg;
  createOptics.mountPopoverVial = createStandalonePopoverVial;
  globalThis.__agyCreateVialPhysics = createVialPhysics;
  globalThis.__agyOpticsHelpers = {
    createVialPhysics,
    renderTriggerVialSvg,
    mountPopoverVial: createStandalonePopoverVial,
    getLiveWallpaper: () => liveWallpaperState,
    setLiveWallpaper,
    subscribeWallpaper: fn => {
      if (typeof fn !== 'function') return () => {};
      wallpaperListeners.add(fn);
      return () => wallpaperListeners.delete(fn);
    },
    defaultWallpaperSwatches: DEFAULT_WALLPAPER_SWATCHES,
    // [light, dark] colour pairs per theme for the settings gallery previews.
    themeSwatches: {
      ...DUAL_PALETTES
    },
    themeAtmospheres: {
      ...THEME_ATMOSPHERES
    }
  };
  globalThis.__agyCreateOptics = createOptics;
})();
