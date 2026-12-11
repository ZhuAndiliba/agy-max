(() => {
  const CONSERVATIVE_FACTOR = 0.92;
  const FROZEN_TTL_MS = 8000;
  const COMBO_WINDOW_MS = 12000;
  const STREAM_IDLE_TO_THINK_MS = 2500;
  const SETTLED_MAX_ITEMS = 512;
  const HISTORICAL_LRU_MAX = 1024;
  const MODEL_LRU_MAX = 32;
  const DIRTY_MAX_ITEMS = 32;
  const DELTA_BATCH_LIMIT = 8;
  const REDUX_DEBOUNCE_MS = 120;
  const DELTA_BATCH_MS = 250;
  const LOCKED_RETRY_DELAY_MS = 1500;
  const LOCKED_RETRY_MAX = 2;
  const STALE_SETTLED_MS = 120000;
  const CATCHUP_DASH_WINDOW_MS = 35000;
  const PROVIDER_POLL_MS = 2000;
  const PROTECTED_PARTICLE_CAP = 180;
  const AMBIENT_PARTICLE_CAP = 120;
  const PARTICLE_POOL_CAP = PROTECTED_PARTICLE_CAP + AMBIENT_PARTICLE_CAP;
  const SUBTLE_PROTECTED_CAP = 120;
  const SUBTLE_AMBIENT_CAP = 80;
  const SUBTLE_PARTICLE_CAP = SUBTLE_PROTECTED_CAP + SUBTLE_AMBIENT_CAP;
  const CANVAS_BLEED_PX = 16;
  const PENDING_FX_QUEUE_MAX = 12;
  const FX_QUEUE_STAGGER_MS = 90;
  const FLOAT_BADGE_MAX = 10;
  const CACHE_DROP_HIT_MAX = 20;
  const CACHE_DROP_MIN_INPUT = 16000;
  const VALID_CID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

  function isStepInFlight(status) {
    if (typeof status === 'string') {
      const s = status.trim().toUpperCase();
      return s === 'PENDING' || s === 'RUNNING' || s === 'GENERATING' || s === 'WAITING' || s === 'QUEUED';
    }
    const n = Number(status);
    return n === 1 || n === 2 || n === 8 || n === 9 || n === 11;
  }

  function isProviderRunning(status) {
    if (typeof status === 'string') {
      const s = status.trim().toUpperCase();
      return s === 'RUNNING' || s === 'WORKING' || s === 'BUSY' || s === 'CANCELING' || s === 'WAITING';
    }
    const n = Number(status);
    return n === 2 || n === 3 || n === 4;
  }

  function formatIntWithCommas(val) {
    const n = Math.max(0, Math.round(Number(val) || 0));
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatShortDeltaNum(val) {
    const n = Math.max(0, Math.round(Number(val) || 0));
    if (n >= 999500) return `+${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1e3) return `+${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return `+${n}`;
  }

  // Mirror of lib/pricing.mjs so client-side layer 1 & 2A stay 100% consistent with server pricing.
  function modelKey(label) {
    return String(label || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/(claude-(?:opus|sonnet|haiku|fable)-\d+)\.(\d+)/, '$1-$2');
  }

  function pricingKey(request) {
    const raw = String(request?.model || '').trim();
    if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*3(?:\b|[-_])/i.test(raw)) return 'gemini-nano-banana-3';
    if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2[.-]1(?:\b|[-_])/i.test(raw)) return 'gemini-nano-banana-2.1';
    if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2[\s-]*lite(?:\b|[-_])/i.test(raw)) return 'gemini-3.1-flash-lite-image';
    if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2(?:\b|[-_])/i.test(raw)) return 'gemini-3.1-flash-image';
    if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*pro(?:\b|[-_])/i.test(raw)) return 'gemini-3-pro-image';
    if (/^(?:gemini[\s-]*)?nano[\s-]*banana(?:\b|[-_])/i.test(raw)) return 'gemini-2.5-flash-image';
    if (/^gemini-flash-worker-agy$/i.test(raw)) return 'gemini-4-hydrogen';
    if (/^gemini-(?:4-)?neon-worker-agy$/i.test(raw)) return 'gemini-4-neon';
    if (/^gemini-pro-(?:default|agent|b)$/i.test(raw)) return 'gemini-3.1-pro';
    if (/^gemini-3-flash-(?:[abd]|agent)$/i.test(raw)) return 'gemini-3.5-flash';
    if (/^gemini-3-flash-c$/i.test(raw)) return 'gemini-3-flash';
    if (/^gemini-3\.8-flash-n$/i.test(raw)) return 'gemini-3.8-flash';
    if (/^gemini-3\.7-flash-safety-le$/i.test(raw)) return 'gemini-3.7-flash';
    if (/orchestrator/i.test(raw)) {
      if (request?.role === 'execution' && /^orchestrator\b/i.test(raw)) return 'gemini-4-hydrogen';
      const claude = raw.match(/(?:claude[\s-]*)?(opus|sonnet|haiku|fable)[\s-]*(\d+)(?:[.-](\d+))?/i);
      if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}${claude[3] ? `-${claude[3]}` : ''}`;
      const gFlash = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*flash/i);
      if (gFlash) return `gemini-${gFlash[1]}-flash`;
      if (/helix/i.test(raw)) return 'gemini-4-helix';
      if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
      if (/neon/i.test(raw)) return 'gemini-4-neon';
      if (/argon/i.test(raw)) return 'gemini-4-argon';
      if (/carbon/i.test(raw)) return 'gemini-4-carbon';
      if (request?.role === 'execution') return 'gemini-4-hydrogen';
      return 'gemini-4-carbon';
    }
    const flashLow = raw.match(/^gemini[\s-]*(3\.[678])[\s-]*flash[\s-]*(?:\(\s*low\s*\)|-low)$/i);
    if (flashLow) return `gemini-${flashLow[1]}-flash-low`;
    if (/^gemini[\s-]*3\.5[\s-]*flash[\s-]*(?:\(\s*extra[\s-]*low\s*\)|-extra-low)$/i.test(raw)) return 'gemini-3.5-flash-extra-low';
    const bareClaude = raw.match(/^(opus|sonnet|haiku|fable)[\s-]+(\d+)(?:[.-](\d+))?(?:\b|\s|\()/i);
    if (bareClaude) return `claude-${bareClaude[1].toLowerCase()}-${bareClaude[2]}${bareClaude[3] ? `-${bareClaude[3]}` : ''}`;
    const codename = raw.match(/^gemini-(hydrogen|neon|helix)(?=-|$)/i);
    if (codename) return `gemini-4-${codename[1].toLowerCase()}`;
    return modelKey(raw);
  }

  function normalizeImageResolution(value, modelRaw = '') {
    const probe = String(value || '').trim().toLowerCase()
      || (String(modelRaw || '').match(/(?:^|[-_\s(])(8k|4k|2k|1k|0\.5k|8192|4096|2048|1024|512)(?:px)?(?=$|[-_\s)])/i)?.[1]?.toLowerCase() || '');
    if (!probe) return '';
    if (probe === '8k' || probe.startsWith('8192')) return '8k';
    if (probe === '4k' || probe.startsWith('4096')) return '4k';
    if (probe === '2k' || probe.startsWith('2048')) return '2k';
    if (probe === '1k' || probe.startsWith('1024')) return '1k';
    if (probe === '0.5k' || probe.startsWith('512')) return '0.5k';
    return '';
  }

  function resolveRate(model, role, rates, timestampMs) {
    if (!model || !Array.isArray(rates) || !rates.length) return null;
    const key = pricingKey({ model, role });
    if (!key) return null;
    let rate = rates.find(r => r && key === r.model);
    if (!rate) {
      let bestLen = -1;
      for (const r of rates) {
        if (r && typeof r.model === 'string' && key.startsWith(r.model + '-') && r.model.length > bestLen) {
          rate = r;
          bestLen = r.model.length;
        }
      }
    }
    if (!rate) return null;
    const ms = Number.isFinite(timestampMs) ? timestampMs : Date.now();
    const date = new Date(ms).toISOString().slice(0, 10);
    const active = rate.until && date >= rate.until ? rate.next : rate;
    if (!active || ![active.input, active.output, active.cache].every(Number.isFinite)) return null;
    return active;
  }

  function estimateCostClient(request, rates) {
    if (!request || !Array.isArray(rates) || !rates.length) return null;
    const active = resolveRate(request.model, request.role, rates, request.timestampMs);
    if (!active) return null;
    const inputTokens = Number(request.inputTokens) || 0;
    const cacheReadTokens = Number(request.cacheReadTokens) || 0;
    const outputTokens = Number(request.outputTokens) || 0;
    const imageOutputTokens = Number(request.imageOutputTokens) || 0;
    let imageCost = 0;
    if (imageOutputTokens > 0 && Number.isFinite(active.imageOutput)) {
      imageCost = (imageOutputTokens * active.imageOutput) / 1e6;
    } else if (active.imageResolutions && typeof active.imageResolutions === 'object') {
      const resKey = normalizeImageResolution(request.imageResolution ?? request.resolution ?? request.imageSize, request.model);
      const perImage = resKey ? active.imageResolutions[resKey] : undefined;
      const explicitCount = Number(request.imageCount);
      if (Number.isFinite(perImage) && (resKey || explicitCount > 0)) {
        imageCost = perImage * (Number.isFinite(explicitCount) && explicitCount > 0 ? explicitCount : 1);
      }
    }
    if (inputTokens + cacheReadTokens + outputTokens <= 0 && imageCost <= 0) return 0;
    const cost = (inputTokens * active.input + cacheReadTokens * active.cache + outputTokens * active.output) / 1e6 + imageCost;
    return Number.isFinite(cost) ? cost : null;
  }

  // O(delta) character-weighted conservative token estimator.
  function scanWeightedDelta(str, startIndex) {
    if (typeof str !== 'string' || startIndex >= str.length) return 0;
    let weight = 0;
    for (let i = Math.max(0, startIndex); i < str.length; i++) {
      const c = str.charCodeAt(i);
      if ((c >= 0x2E80 && c <= 0x9FFF) || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0xFF00 && c <= 0xFFEF)) {
        weight += 0.62;
      } else if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
        weight += 0.22;
      } else if (c <= 127) {
        weight += 0.30;
      } else {
        weight += 0.55;
      }
    }
    return weight;
  }

  function computeCacheHitPercent(req) {
    if (Number.isFinite(req?.cacheHitPercent)) return req.cacheHitPercent;
    const freshIn = Number(req?.inputTokens) || 0;
    const cacheRead = Number(req?.cacheReadTokens) || 0;
    const totalIn = freshIn + cacheRead;
    return totalIn > 0 ? Number(((cacheRead / totalIn) * 100).toFixed(1)) : null;
  }

  function isCacheDropCrit(req) {
    const inputTokens = Number(req?.inputTokens) || 0;
    const hit = computeCacheHitPercent(req);
    return hit != null && hit < CACHE_DROP_HIT_MAX && inputTokens >= CACHE_DROP_MIN_INPUT;
  }

  function matchAccountItem(item, activeEmail, accountEmails, hasAnyAttr) {
    const active = String(activeEmail || '').trim().toLowerCase();
    if (!active || !hasAnyAttr) return true;
    const itemEmail = String(item?.accountEmail || '').trim().toLowerCase();
    const list = Array.isArray(accountEmails) ? accountEmails : [];
    if (!itemEmail) return list.length <= 1;
    return itemEmail === active;
  }

  function isRangeLiveEligible(preset, range, nowMs) {
    if (preset === 'yesterday') return false;
    if (preset === 'custom') {
      return Boolean(range && Number.isFinite(range.end) && range.end > nowMs);
    }
    return true;
  }

  function resolveEffectiveFetchedAtMs(accountFetchedAt, accounts, activeEmail) {
    if (Number.isFinite(accountFetchedAt)) return accountFetchedAt;
    const list = Array.isArray(accounts?.accounts) ? accounts.accounts : null;
    if (!list || !list.length) return null;
    const normEmail = String(activeEmail || '').trim().toLowerCase();
    const matched = (normEmail && list.find(a => String(a?.email || '').trim().toLowerCase() === normEmail))
      || (accounts.activeId && list.find(a => a?.id === accounts.activeId))
      || null;
    return Number.isFinite(matched?.syncedAtMs) ? matched.syncedAtMs : null;
  }

  function matchesLiveRange(req, ctx, nowMs) {
    const { preset, range, activeEmail, accountFetchedAt, accounts } = ctx || {};
    if (!isRangeLiveEligible(preset, range, nowMs)) return false;
    if (!req || !Number.isFinite(req.timestampMs)) return false;
    const rangeEnd = Number.isFinite(range?.end) ? range.end : nowMs;
    const effectiveEnd = Math.max(rangeEnd, nowMs + 5000);
    if (req.timestampMs > effectiveEnd) return false;
    const rangeStart = Number.isFinite(range?.start) ? range.start : 0;

    if (preset !== 'weeklyQuota') {
      return req.timestampMs >= rangeStart;
    }

    const billedAt = req.timestampMs + (Number.isFinite(req.durationMs) && req.durationMs > 0 ? req.durationMs : 0);
    const pools = Array.isArray(range?.pools) ? range.pools : [];
    if (!pools.length) return billedAt >= rangeStart;

    const poolKeyFn = globalThis.__agyDashboard?.requestQuotaPoolKey;
    if (typeof poolKeyFn !== 'function') return billedAt >= rangeStart;

    const poolMap = new Map();
    for (const p of pools) {
      if (p && p.key) poolMap.set(p.key, p);
    }
    const hasArgonPool = poolMap.has('argon');
    const hasCarbonPool = poolMap.has('carbon');
    const poolKey = poolKeyFn(req.model, hasArgonPool, hasCarbonPool, req.role);
    const pool = poolKey ? poolMap.get(poolKey) : null;
    const effectiveFetchedAtMs = resolveEffectiveFetchedAtMs(accountFetchedAt, accounts, activeEmail);

    if (pool) {
      if (pool.state === 'active') return billedAt >= pool.startMs;
      if (pool.state === 'expired') return billedAt >= pool.resetTimeMs;
      if (pool.state === 'unstarted') {
        return Number.isFinite(effectiveFetchedAtMs) && effectiveFetchedAtMs <= nowMs
          ? billedAt >= effectiveFetchedAtMs
          : false;
      }
      return billedAt >= pool.startMs;
    }

    if (range?.status === 'unstarted') {
      return Number.isFinite(effectiveFetchedAtMs) && effectiveFetchedAtMs <= nowMs
        ? billedAt >= effectiveFetchedAtMs
        : false;
    }
    return billedAt >= rangeStart;
  }

  function unrefTimer(id) {
    try { id?.unref?.(); } catch {}
    return id;
  }

  function formatSummaryTimestamp(secOrObj) {
    if (typeof secOrObj === 'number') {
      if (!Number.isFinite(secOrObj) || secOrObj <= 0) return 0;
      return secOrObj > 1e11 ? secOrObj / 1000 : secOrObj;
    }
    if (typeof secOrObj === 'string') {
      const trimmed = secOrObj.trim();
      if (!trimmed) return 0;
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const num = Number(trimmed);
        if (!Number.isFinite(num) || num <= 0) return 0;
        return num > 1e11 ? num / 1000 : num;
      }
      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) && parsed > 0 ? parsed / 1000 : 0;
    }
    if (secOrObj && typeof secOrObj === 'object') {
      const s = Number(secOrObj.seconds);
      if (Number.isFinite(s) && s > 0) {
        const sec = s > 1e11 ? s / 1000 : s;
        const nanos = Number(secOrObj.nanos);
        return Number.isFinite(nanos) && nanos > 0 ? sec + nanos / 1e9 : sec;
      }
    }
    return 0;
  }

  const STYLE_TEXT = `
    .agy-lb-metrics{position:relative;isolation:isolate;--agy-lb-cyan:#22D3EE;--agy-lb-purple:#C084FC;--agy-lb-gold:#FBBF24;--agy-lb-crimson:#FB7185;--agy-lb-emerald:#34D399}
    .agy-lb-metrics[data-theme-tone="light"]{--agy-lb-cyan:#0284C7;--agy-lb-purple:#7C3AED;--agy-lb-gold:#D97706;--agy-lb-crimson:#E11D48;--agy-lb-emerald:#059669}
    .agy-lb-canvas{position:absolute;inset:-16px;width:calc(100% + 32px);height:calc(100% + 32px);pointer-events:none;z-index:2}
    .agy-lb-card{position:relative;transition:border-color 220ms ease,box-shadow 260ms ease}
    .agy-lb-card>:not(.agy-lb-float){position:relative;z-index:4}
    .agy-lb-metrics[data-motion="full"] .agy-lb-card{border-color:color-mix(in srgb,var(--agy-lb-cyan) 28%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 10%,transparent)}
    .agy-lb-metrics[data-motion="subtle"] .agy-lb-card{border-color:color-mix(in srgb,var(--agy-lb-cyan) 18%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 6%,transparent)}
    @keyframes agy-lb-think-breathe{0%,100%{border-color:color-mix(in srgb,var(--agy-lb-purple) 78%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-purple) 42%,transparent),0 8px 26px -12px color-mix(in srgb,var(--agy-lb-purple) 64%,transparent)}50%{border-color:color-mix(in srgb,var(--agy-lb-gold) 86%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-gold) 50%,transparent),0 10px 30px -10px color-mix(in srgb,var(--agy-lb-gold) 58%,transparent)}}
    @keyframes agy-lb-think-bar{0%{background-position:0% 50%;opacity:.72}50%{background-position:100% 50%;opacity:1}100%{background-position:200% 50%;opacity:.72}}
    @keyframes agy-lb-stream-glow{0%,100%{border-color:color-mix(in srgb,var(--agy-lb-cyan) 76%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 36%,transparent),0 8px 26px -12px color-mix(in srgb,var(--agy-lb-cyan) 58%,transparent)}50%{border-color:color-mix(in srgb,var(--agy-lb-cyan) 92%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 50%,transparent),0 10px 30px -10px color-mix(in srgb,var(--agy-lb-purple) 45%,transparent)}}
    @keyframes agy-lb-stream-subtle{0%,100%{border-color:color-mix(in srgb,var(--agy-lb-cyan) 54%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 22%,transparent),0 6px 18px -12px color-mix(in srgb,var(--agy-lb-cyan) 34%,transparent)}50%{border-color:color-mix(in srgb,var(--agy-lb-cyan) 74%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 34%,transparent),0 8px 22px -10px color-mix(in srgb,var(--agy-lb-purple) 28%,transparent)}}
    @keyframes agy-lb-stream-bar{0%{background-position:0% 50%;opacity:.78}50%{background-position:100% 50%;opacity:1}100%{background-position:200% 50%;opacity:.78}}
    .agy-lb-card::before{content:"";position:absolute;left:10px;right:10px;top:0;height:2.5px;border-radius:9999px;pointer-events:none;opacity:0;z-index:4;transition:opacity 220ms ease}
    .agy-lb-metrics[data-motion="full"] .agy-lb-card[data-phase="thinking"]{animation:agy-lb-think-breathe 1.8s ease-in-out infinite}
    .agy-lb-metrics[data-motion="full"] .agy-lb-card[data-phase="thinking"]::before{opacity:1;background:linear-gradient(90deg,transparent 0%,var(--agy-lb-purple) 26%,var(--agy-lb-gold) 52%,var(--agy-lb-purple) 78%,transparent 100%);background-size:200% 100%;box-shadow:0 0 10px color-mix(in srgb,var(--agy-lb-purple) 55%,transparent);animation:agy-lb-think-bar 1.8s linear infinite}
    .agy-lb-metrics[data-motion="subtle"] .agy-lb-card[data-phase="thinking"]{border-color:color-mix(in srgb,var(--agy-lb-purple) 62%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-purple) 28%,transparent)}
    .agy-lb-metrics[data-motion="subtle"] .agy-lb-card[data-phase="thinking"]::before{opacity:.78;background:linear-gradient(90deg,transparent 0%,var(--agy-lb-purple) 30%,var(--agy-lb-gold) 55%,transparent 100%)}
    .agy-lb-metrics[data-motion="full"] .agy-lb-card[data-phase="streaming"],.agy-lb-metrics[data-motion="full"] .agy-lb-card[data-streaming="true"]{animation:agy-lb-stream-glow 1.25s ease-in-out infinite}
    .agy-lb-metrics[data-motion="full"] .agy-lb-card[data-phase="streaming"]::before,.agy-lb-metrics[data-motion="full"] .agy-lb-card[data-streaming="true"]::before{opacity:1;background:linear-gradient(90deg,transparent 0%,var(--agy-lb-cyan) 24%,var(--agy-lb-purple) 52%,var(--agy-lb-cyan) 78%,transparent 100%);background-size:200% 100%;box-shadow:0 0 10px color-mix(in srgb,var(--agy-lb-cyan) 58%,transparent);animation:agy-lb-stream-bar 1.35s linear infinite}
    .agy-lb-metrics[data-motion="subtle"] .agy-lb-card[data-phase="streaming"],.agy-lb-metrics[data-motion="subtle"] .agy-lb-card[data-streaming="true"]{border-color:color-mix(in srgb,var(--agy-lb-cyan) 54%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-cyan) 24%,transparent);animation:agy-lb-stream-subtle 1.6s ease-in-out infinite}
    .agy-lb-metrics[data-motion="subtle"] .agy-lb-card[data-phase="streaming"]::before,.agy-lb-metrics[data-motion="subtle"] .agy-lb-card[data-streaming="true"]::before{opacity:.82;background:linear-gradient(90deg,transparent 0%,var(--agy-lb-cyan) 26%,var(--agy-lb-purple) 56%,var(--agy-lb-cyan) 82%,transparent 100%);background-size:200% 100%;animation:agy-lb-stream-bar 2.2s linear infinite}
    .agy-lb-metrics[data-motion="full"] .agy-lb-card[data-phase="idle"][data-bg-active="true"]{border-color:color-mix(in srgb,var(--agy-lb-purple) 46%,var(--border));box-shadow:0 0 0 1px color-mix(in srgb,var(--agy-lb-purple) 20%,transparent),0 6px 20px -14px color-mix(in srgb,var(--agy-lb-purple) 42%,transparent)}
    @keyframes agy-lb-card-flash-anim{0%{border-color:color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 92%,var(--border));box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 78%,transparent),inset 0 0 28px color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 28%,transparent),0 10px 28px -10px color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 54%,transparent)}38%{border-color:color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 72%,var(--border));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 44%,transparent),inset 0 0 18px color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 14%,transparent),0 6px 20px -10px color-mix(in srgb,var(--agy-lb-flash-color,var(--agy-lb-cyan)) 32%,transparent)}100%{border-color:var(--border);box-shadow:inset 0 0 0 0 transparent,inset 0 0 0 0 transparent,0 0 0 0 transparent}}
    .agy-lb-card.agy-lb-card-flash{animation:agy-lb-card-flash-anim 560ms cubic-bezier(0.22,1,0.36,1)}
    .agy-lb-value-wrap{display:inline-flex;align-items:baseline;flex-wrap:nowrap;min-width:0;max-width:100%;transform-origin:left center}
    .agy-lb-tok-main{transition:font-size 160ms ease}
    .agy-lb-tok-main[data-expanded="long"]{font-size:21px;letter-spacing:-.02em}
    @keyframes agy-lb-pulse{0%{transform:scale(1)}38%{transform:scale(1.04)}100%{transform:scale(1)}}
    @keyframes agy-lb-pop{0%{transform:scale(1)}26%{transform:scale(1.16);color:var(--agy-lb-cyan)}62%{transform:scale(.98)}100%{transform:scale(1)}}
    @keyframes agy-lb-crit-pop{0%{transform:scale(1)}22%{transform:scale(1.22);color:var(--agy-lb-crimson)}54%{transform:scale(.97);color:var(--agy-lb-gold)}100%{transform:scale(1)}}
    .agy-lb-pulse{animation:agy-lb-pulse 320ms cubic-bezier(0.22,1,0.36,1)}
    .agy-lb-pop{animation:agy-lb-pop 460ms cubic-bezier(0.22,1,0.36,1)}
    .agy-lb-crit{animation:agy-lb-crit-pop 640ms cubic-bezier(0.22,1,0.36,1)}
    @keyframes agy-lb-shake{0%,100%{transform:translate3d(0,0,0)}18%{transform:translate3d(-3px,1.5px,0)}36%{transform:translate3d(3px,-1.5px,0)}54%{transform:translate3d(-2px,-1px,0)}72%{transform:translate3d(2px,1px,0)}88%{transform:translate3d(-1px,0,0)}}
    .agy-lb-card-shake{animation:agy-lb-shake 340ms ease-in-out!important;border-color:var(--agy-lb-crimson)!important;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--agy-lb-crimson) 68%,transparent),0 10px 26px -10px color-mix(in srgb,var(--agy-lb-crimson) 58%,transparent)!important}
    .agy-lb-card>.pt-row{flex-wrap:nowrap;gap:8px;min-width:0}
    .agy-lb-card>.pt-row>:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .agy-lb-head-right{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}
    .agy-lb-phase-badge{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:9999px;font-size:11px;line-height:16px;font-weight:700;letter-spacing:.01em;font-variant-numeric:tabular-nums;white-space:nowrap}
    .agy-lb-phase-badge[data-phase="thinking"]{background:color-mix(in srgb,var(--agy-lb-purple) 16%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-purple) 58%,transparent);color:var(--agy-lb-purple)}
    .agy-lb-phase-badge[data-phase="streaming"]{background:color-mix(in srgb,var(--agy-lb-cyan) 15%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-cyan) 58%,transparent);color:var(--agy-lb-cyan)}
    .agy-lb-bg-badge{background:color-mix(in srgb,var(--agy-lb-gold) 16%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-gold) 58%,transparent);color:var(--agy-lb-gold)}
    .agy-lb-crit-badge{background:color-mix(in srgb,var(--agy-lb-crimson) 18%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-crimson) 68%,transparent);color:var(--pt-error-text,var(--agy-lb-crimson))}
    .agy-lb-badge-sep{opacity:.38;margin:0 1px;font-weight:500}
    .agy-lb-pulse-dot{width:6px;height:6px;border-radius:9999px;background:currentColor;box-shadow:0 0 6px currentColor;animation:agy-lb-dot-pulse 1.1s ease-in-out infinite}
    @keyframes agy-lb-dot-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.42;transform:scale(.76)}}
    .agy-lb-combo{display:inline-flex;align-items:center;margin-left:8px;align-self:center;flex-shrink:0;white-space:nowrap;padding:1px 7px;border-radius:9999px;font-size:11px;line-height:16px;font-weight:700;letter-spacing:.02em;font-variant-numeric:tabular-nums;background:color-mix(in srgb,var(--agy-lb-cyan) 18%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-cyan) 66%,transparent);color:var(--agy-lb-cyan);box-shadow:0 2px 10px -2px color-mix(in srgb,var(--agy-lb-cyan) 42%,transparent);animation:agy-lb-combo-in 320ms cubic-bezier(0.22,1,0.36,1)}
    .agy-lb-combo[data-tier="super"]{background:color-mix(in srgb,var(--agy-lb-gold) 24%,var(--card));border-color:color-mix(in srgb,var(--agy-lb-gold) 78%,transparent);color:var(--agy-lb-gold);box-shadow:0 2px 12px -2px color-mix(in srgb,var(--agy-lb-gold) 48%,transparent)}
    .agy-lb-combo[data-tier="crit"]{background:color-mix(in srgb,var(--agy-lb-crimson) 24%,var(--card));border-color:color-mix(in srgb,var(--agy-lb-crimson) 82%,transparent);color:var(--pt-error-text,var(--agy-lb-crimson));box-shadow:0 2px 14px -2px color-mix(in srgb,var(--agy-lb-crimson) 56%,transparent)}
    @keyframes agy-lb-combo-in{0%{transform:scale(.58);opacity:0}52%{transform:scale(1.22);opacity:1}80%{transform:scale(.95);opacity:1}100%{transform:scale(1);opacity:1}}
    .agy-lb-rate{display:inline-flex;align-items:center;padding:1px 7px;border-radius:9999px;font-size:11px;line-height:16px;font-weight:700;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums;color:var(--agy-lb-cyan);background:color-mix(in srgb,var(--agy-lb-cyan) 14%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-cyan) 50%,transparent);white-space:nowrap}
    .agy-lb-tok-delta{display:inline-flex;align-items:center;margin-left:6px;padding:0 5px;border-radius:9999px;font-size:11px;line-height:17px;align-self:center;flex-shrink:0;font-weight:700;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--agy-lb-cyan);background:color-mix(in srgb,var(--agy-lb-cyan) 15%,var(--card));border:1px solid color-mix(in srgb,var(--agy-lb-cyan) 48%,transparent)}
    .agy-lb-tok-delta[data-phase="thinking"]{color:var(--agy-lb-purple);background:color-mix(in srgb,var(--agy-lb-purple) 15%,var(--card));border-color:color-mix(in srgb,var(--agy-lb-purple) 52%,transparent)}
    .agy-lb-micro{display:inline-flex;align-items:baseline;margin-left:3px;padding:1px 4px;border-radius:5px;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:13px;line-height:18px;align-self:baseline;font-weight:600;font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--agy-lb-cyan) 72%,var(--muted-foreground));background:color-mix(in srgb,var(--agy-lb-cyan) 10%,var(--secondary));border:1px solid color-mix(in srgb,var(--agy-lb-cyan) 24%,transparent);opacity:.86;transition:opacity 180ms ease,color 180ms ease,border-color 180ms ease,background-color 180ms ease,box-shadow 180ms ease}
    .agy-lb-micro[data-live="true"]{font-weight:700;opacity:1;color:var(--agy-lb-cyan);background:color-mix(in srgb,var(--agy-lb-cyan) 16%,var(--secondary));border-color:color-mix(in srgb,var(--agy-lb-cyan) 54%,transparent);box-shadow:0 0 10px -2px color-mix(in srgb,var(--agy-lb-cyan) 36%,transparent)}
    .agy-lb-micro[data-live="true"][data-phase="thinking"]{color:var(--agy-lb-gold);background:color-mix(in srgb,var(--agy-lb-gold) 15%,var(--secondary));border-color:color-mix(in srgb,var(--agy-lb-gold) 54%,transparent);box-shadow:0 0 10px -2px color-mix(in srgb,var(--agy-lb-gold) 34%,transparent)}
    .agy-lb-float{position:absolute;right:12px;bottom:42px;left:auto;top:auto;transform:none;z-index:6;pointer-events:none;padding:1px 7px;border-radius:9999px;font-size:11px;line-height:16px;font-weight:700;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--agy-lb-cyan);background:color-mix(in srgb,var(--card) 90%,var(--agy-lb-cyan));border:1px solid color-mix(in srgb,var(--agy-lb-cyan) 44%,transparent);box-shadow:0 2px 8px color-mix(in srgb,var(--agy-lb-cyan) 18%,transparent);animation:agy-lb-float-up 950ms cubic-bezier(0.16,1,0.3,1) forwards}
    .agy-lb-float[data-tone="cost"]{color:var(--agy-lb-gold);background:color-mix(in srgb,var(--card) 90%,var(--agy-lb-gold));border-color:color-mix(in srgb,var(--agy-lb-gold) 48%,transparent);box-shadow:0 2px 8px color-mix(in srgb,var(--agy-lb-gold) 18%,transparent)}
    .agy-lb-float[data-tone="settle"]{color:var(--agy-lb-emerald);background:color-mix(in srgb,var(--card) 90%,var(--agy-lb-emerald));border-color:color-mix(in srgb,var(--agy-lb-emerald) 48%,transparent);box-shadow:0 2px 8px color-mix(in srgb,var(--agy-lb-emerald) 18%,transparent)}
    .agy-lb-float[data-tone="crit"]{color:var(--pt-error-text,var(--agy-lb-crimson));background:color-mix(in srgb,var(--card) 88%,var(--agy-lb-crimson));border-color:color-mix(in srgb,var(--agy-lb-crimson) 62%,transparent);box-shadow:0 2px 10px color-mix(in srgb,var(--agy-lb-crimson) 26%,transparent)}
    @keyframes agy-lb-float-up{0%{opacity:0;transform:translateY(3px) scale(.94)}18%{opacity:1;transform:translateY(0) scale(1)}78%{opacity:.95;transform:translateY(-6px) scale(1)}100%{opacity:0;transform:translateY(-8px) scale(.97)}}
    .agy-lb-spark-wrap{position:relative;display:block}
    .agy-lb-spark-dot{position:absolute;right:1px;bottom:4px;width:6px;height:6px;border-radius:9999px;pointer-events:none;background:var(--agy-lb-cyan);box-shadow:0 0 8px var(--agy-lb-cyan);animation:agy-lb-dot-pulse 1.1s ease-in-out infinite}
    .agy-lb-spark-dot[data-phase="thinking"]{background:var(--agy-lb-purple);box-shadow:0 0 8px var(--agy-lb-purple)}
    .agy-lb-metrics[data-motion="eco"] .agy-lb-canvas,.agy-lb-metrics[data-motion="reduced"] .agy-lb-canvas,.agy-lb-metrics[data-motion="eco"] .agy-lb-float,.agy-lb-metrics[data-motion="reduced"] .agy-lb-float,.agy-lb-metrics[data-motion="eco"] .agy-lb-spark-dot,.agy-lb-metrics[data-motion="reduced"] .agy-lb-spark-dot,.agy-lb-metrics[data-motion="eco"] .agy-lb-card::before,.agy-lb-metrics[data-motion="reduced"] .agy-lb-card::before{display:none!important}
    .agy-lb-metrics[data-motion="eco"] .agy-lb-card,.agy-lb-metrics[data-motion="reduced"] .agy-lb-card,.agy-lb-metrics[data-motion="eco"] .agy-lb-card-flash,.agy-lb-metrics[data-motion="reduced"] .agy-lb-card-flash,.agy-lb-metrics[data-motion="eco"] .agy-lb-pulse-dot,.agy-lb-metrics[data-motion="reduced"] .agy-lb-pulse-dot,.agy-lb-metrics[data-motion="eco"] .agy-lb-combo,.agy-lb-metrics[data-motion="reduced"] .agy-lb-combo,.agy-lb-metrics[data-motion="eco"] .agy-lb-pulse,.agy-lb-metrics[data-motion="reduced"] .agy-lb-pulse,.agy-lb-metrics[data-motion="eco"] .agy-lb-pop,.agy-lb-metrics[data-motion="reduced"] .agy-lb-pop,.agy-lb-metrics[data-motion="eco"] .agy-lb-crit,.agy-lb-metrics[data-motion="reduced"] .agy-lb-crit,.agy-lb-metrics[data-motion="eco"] .agy-lb-card-shake,.agy-lb-metrics[data-motion="reduced"] .agy-lb-card-shake{animation:none!important}
    .agy-lb-metrics[data-motion="eco"] .agy-lb-micro,.agy-lb-metrics[data-motion="reduced"] .agy-lb-micro,.agy-lb-metrics[data-motion="eco"] .agy-lb-tok-delta,.agy-lb-metrics[data-motion="reduced"] .agy-lb-tok-delta,.agy-lb-metrics[data-motion="eco"] .agy-lb-rate,.agy-lb-metrics[data-motion="reduced"] .agy-lb-rate{box-shadow:none!important;text-shadow:none!important}
    .agy-lb-notice{margin-bottom:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}
  `;

  globalThis.__agyCreateLiveBurn = function createLiveBurn(env = {}) {
    const doc = env.document || (typeof document !== 'undefined' ? document : null);
    const win = env.window || (typeof window !== 'undefined' ? window : globalThis);
    const adapter = env.adapter || null;
    const requestFn = typeof env.request === 'function' ? env.request : null;
    const getOptions = () => (typeof env.options === 'function' ? env.options() : env.options) || {};
    const changeFn = typeof env.change === 'function' ? env.change : () => {};
    const hasMod = id => (typeof env.hasModule === 'function' ? Boolean(env.hasModule(id)) : true);
    const getCurrentId = () => (typeof env.currentId === 'function' ? String(env.currentId() || '') : '');
    const isSsh = () => (typeof env.isSsh === 'function' ? Boolean(env.isSsh()) : Boolean(env.isSsh));
    const getDashboard = () => (typeof env.dashboard === 'function' ? env.dashboard() : env.dashboard) || null;
    const getCnyRate = () => {
      const val = typeof env.cnyRate === 'function' ? env.cnyRate() : env.cnyRate;
      return Number.isFinite(val) && val > 0 ? val : 6.7;
    };
    const uiText = (zh, en) => (typeof env.uiText === 'function' ? env.uiText(zh, en) : zh);

    let disposed = false;
    const engineStartedAtMs = Date.now();
    let styleEl = null;
    let overviewVisibleCount = 0;
    let lastMountedOverviewVisible = false;
    const activeStages = new Set();
    let lastViewFilterCtx = null;
    let lastComboScopeKey = '';

    // Independent micro-store isolated from native-ui emit().
    const liveListeners = new Set();
    let liveRev = 0;
    let streamNotifyTimer = null;
    let lastStreamNotifyAtMs = 0;
    let pulseSeq = 0;
    let fxQueueSeq = 0;

    // Core 1 + 2 + 4 memory-only state.
    const state = {
      baseRequestIds: new Set(),
      seenHistoricalIds: new Set(),
      baseUpdatedAtMs: 0,
      pricingRates: [],
      settledById: new Map(),
      streamsByCid: new Map(),
      activePhasesByCid: new Map(),
      activeBgCount: 0,
      lastModelByCid: new Map(),
      summaryBaseline: new Map(),
      dbStampsByCid: new Map(),
      dirtyCids: new Set(),
      retryCounts: new Map(),
      deltaInFlight: false,
      lastPulse: null,
      pendingFxQueue: [],
      combo: { count: 0, lastAtMs: 0 },
      cacheDropAlertUntilMs: 0
    };

    // 60fps direct-DOM rolling interpolation state (0 React re-renders during roll).
    const roll = {
      initialized: false,
      curReq: 0,
      targetReq: 0,
      curTok: 0,
      targetTok: 0,
      curStreamTok: 0,
      targetStreamTok: 0,
      curCost: 0,
      targetCost: 0,
      turboUntilMs: 0,
      turboRemainMs: 0,
      fullTokUntilMs: 0,
      settleDeltaTok: 0,
      liveStreamOutput: 0,
      activeStreamOutput: 0,
      eligible: true,
      lastCtxKey: '',
      isPendingEmpty: false,
      isUnavailableEmpty: false,
      hasCost: false,
      showMicro: true,
      phase: 'idle',
      fmtN: v => (v == null ? '-' : String(v)),
      fmtMoney: v => (v == null ? '-' : `$${Number(v).toFixed(2)}`),
      lastReqText: '',
      lastTokText: '',
      lastTokDeltaText: '',
      lastTokDeltaVisible: false,
      lastCostMainText: '',
      lastCostMicroText: ''
    };

    // Layer 1 provider subscriptions & timers.
    const providerUnsubs = new Map();
    const mountedProviderCids = new Set();
    let providerPollTimer = null;
    let frozenSweepTimer = null;
    let comboExpireTimer = null;
    let fullTokCollapseTimer = null;

    // Layer 2B Redux subscription & timers.
    let storeUnsub = null;
    let lastSummariesRef = null;
    let lastExtSummariesRef = null;
    let baselineInitialized = false;
    let reduxDebounceTimer = null;
    let deltaBatchTimer = null;
    const retryTimers = new Map();

    // Motion & reduced-motion state.
    let lastOptionsSig = '';
    let reducedMotionMql = null;
    let prefersReducedMotion = false;
    const onReducedMotionChange = ev => {
      prefersReducedMotion = Boolean(ev?.matches);
      lastOptionsSig = '';
      if (prefersReducedMotion) {
        clearPendingFxQueue();
        detachCanvasStage();
      }
      notifyImmediate();
    };

    try {
      if (typeof win?.matchMedia === 'function') {
        reducedMotionMql = win.matchMedia('(prefers-reduced-motion: reduce)');
        prefersReducedMotion = Boolean(reducedMotionMql?.matches);
        if (typeof reducedMotionMql?.addEventListener === 'function') {
          reducedMotionMql.addEventListener('change', onReducedMotionChange);
        } else if (typeof reducedMotionMql?.addListener === 'function') {
          reducedMotionMql.addListener(onReducedMotionChange);
        }
      }
    } catch {}

    function getMotionProfile() {
      const opts = getOptions();
      // P0: OS prefers-reduced-motion: reduce
      if (prefersReducedMotion) {
        return {
          tier: 'reduced',
          particles: false,
          pop: false,
          shake: false,
          glow: 'none',
          maxParticles: 0,
          fpsLimit: 0,
          tickMs: 500
        };
      }
      // P1: memory-guard Eco CSS
      if (opts.memoryEcoCss === true) {
        return {
          tier: 'eco',
          particles: false,
          pop: false,
          shake: false,
          glow: 'none',
          maxParticles: 0,
          fpsLimit: 0,
          tickMs: 500
        };
      }
      // P2: optics subtle motion level
      if (hasMod('optics') && opts.motionLevel === 'subtle') {
        return {
          tier: 'subtle',
          particles: true,
          pop: true,
          shake: false,
          glow: 'soft',
          maxParticles: SUBTLE_PARTICLE_CAP,
          fpsLimit: 60,
          tickMs: 80
        };
      }
      // P3: optics motionLevel === 'off' or optics not installed -> full cyber particles enabled
      return {
        tier: 'full',
        particles: true,
        pop: true,
        shake: true,
        glow: 'full',
        maxParticles: PARTICLE_POOL_CAP,
        fpsLimit: 60,
        tickMs: 65
      };
    }

    function isActive() {
      if (disposed) return false;
      const opts = getOptions();
      return opts.enabled !== false
        && hasMod('live-burn')
        && hasMod('telemetry')
        && opts.liveBurnEnabled !== false;
    }

    function isRollingMode() {
      const opts = getOptions();
      return (opts.liveBurnMode || 'rolling') !== 'settled';
    }

    function isDocVisible() {
      return !doc || doc.visibilityState !== 'hidden';
    }

    function isOverviewVisible() {
      return overviewVisibleCount > 0;
    }

    function getPrimaryActiveStage() {
      for (const node of [...activeStages]) {
        if (!node || node.isConnected === false) activeStages.delete(node);
      }
      return activeStages.values().next().value || null;
    }

    function isPrimaryActiveStage(node) {
      if (!node) return true;
      const primary = getPrimaryActiveStage();
      return !primary || primary === node;
    }

    function subscribeStore(listener) {
      if (disposed || typeof listener !== 'function') return () => {};
      liveListeners.add(listener);
      return () => { liveListeners.delete(listener); };
    }

    function getStoreRev() {
      return liveRev;
    }

    function emitLiveStore() {
      if (disposed) return;
      liveRev++;
      for (const fn of [...liveListeners]) {
        try { fn(); } catch {}
      }
    }

    function notifyImmediate() {
      if (disposed) return;
      if (streamNotifyTimer !== null) {
        clearTimeout(streamNotifyTimer);
        streamNotifyTimer = null;
      }
      lastStreamNotifyAtMs = Date.now();
      emitLiveStore();
    }

    function notifyStreamThrottled() {
      if (disposed) return;
      const interval = getMotionProfile().tickMs;
      const now = Date.now();
      const elapsed = now - lastStreamNotifyAtMs;
      if (elapsed >= interval) {
        notifyImmediate();
        return;
      }
      if (streamNotifyTimer !== null) return;
      streamNotifyTimer = unrefTimer(setTimeout(() => {
        streamNotifyTimer = null;
        if (disposed) return;
        lastStreamNotifyAtMs = Date.now();
        emitLiveStore();
      }, Math.max(16, interval - elapsed)));
    }

    function ensureStyle() {
      if (disposed || styleEl || !doc?.head?.appendChild || typeof doc.createElement !== 'function') return;
      styleEl = doc.createElement('style');
      if (styleEl.dataset) styleEl.dataset.agyLiveBurnStyle = '';
      else styleEl.setAttribute?.('data-agy-live-burn-style', '');
      styleEl.textContent = STYLE_TEXT;
      doc.head.appendChild(styleEl);
    }

    function setModelLru(cid, modelName) {
      if (!cid || !modelName) return;
      state.lastModelByCid.delete(cid);
      state.lastModelByCid.set(cid, modelName);
      while (state.lastModelByCid.size > MODEL_LRU_MAX) {
        const oldest = state.lastModelByCid.keys().next().value;
        if (oldest === undefined) break;
        state.lastModelByCid.delete(oldest);
      }
    }

    function putSettled(id, entry) {
      if (!id) return;
      state.settledById.delete(id);
      state.settledById.set(id, entry);
      while (state.settledById.size > SETTLED_MAX_ITEMS) {
        const oldest = state.settledById.keys().next().value;
        if (oldest === undefined) break;
        state.settledById.delete(oldest);
      }
    }

    function rememberHistoricalId(id) {
      if (!id) return;
      state.seenHistoricalIds.delete(id);
      state.seenHistoricalIds.add(id);
      while (state.seenHistoricalIds.size > HISTORICAL_LRU_MAX) {
        const oldest = state.seenHistoricalIds.keys().next().value;
        if (oldest === undefined) break;
        state.seenHistoricalIds.delete(oldest);
      }
    }

    function isHistoricalRequest(raw) {
      if (raw?.timestampMs == null || raw?.timestampMs === '') return false;
      const rawTs = Number(raw.timestampMs);
      if (!Number.isFinite(rawTs) || rawTs <= 0) return false;
      const dur = Number.isFinite(raw?.durationMs) && raw.durationMs > 0 ? raw.durationMs : 0;
      const billedAt = rawTs + dur;
      if (state.baseUpdatedAtMs === 0) {
        return billedAt < engineStartedAtMs - 3000;
      }
      return billedAt < Math.min(state.baseUpdatedAtMs, engineStartedAtMs) - 5000;
    }

    function matchesActivePulseScope(normalized, nowMs) {
      if (!lastViewFilterCtx) return true;
      if (!lastViewFilterCtx.eligible) return false;
      return matchAccountItem(
        normalized,
        lastViewFilterCtx.activeEmail,
        lastViewFilterCtx.accountEmails,
        lastViewFilterCtx.hasAnyAttr
      ) && matchesLiveRange(normalized, lastViewFilterCtx, nowMs);
    }

    function resetCombo() {
      if (comboExpireTimer !== null) {
        clearTimeout(comboExpireTimer);
        comboExpireTimer = null;
      }
      state.combo.count = 0;
      state.combo.lastAtMs = 0;
    }

    function scheduleComboExpiry(refNowMs = Date.now()) {
      if (comboExpireTimer !== null) {
        clearTimeout(comboExpireTimer);
        comboExpireTimer = null;
      }
      if (disposed || state.combo.count <= 0) return;
      const elapsed = Math.max(0, refNowMs - state.combo.lastAtMs);
      const remainMs = Math.max(0, COMBO_WINDOW_MS - elapsed);
      comboExpireTimer = unrefTimer(setTimeout(() => {
        comboExpireTimer = null;
        if (disposed || state.combo.count <= 0) return;
        const curNow = Date.now();
        if ((curNow - state.combo.lastAtMs) >= COMBO_WINDOW_MS) {
          state.combo.count = 0;
          state.combo.lastAtMs = 0;
          notifyImmediate();
        } else {
          scheduleComboExpiry(curNow);
        }
      }, remainMs + 25));
    }

    function bumpCombo(nowMs, increment = 1) {
      const step = Math.max(1, Number(increment) || 1);
      if (state.combo.count > 0 && (nowMs - state.combo.lastAtMs) < COMBO_WINDOW_MS) {
        state.combo.count = Math.min(99, state.combo.count + step);
      } else {
        state.combo.count = Math.min(99, step);
      }
      state.combo.lastAtMs = nowMs;
      scheduleComboExpiry(nowMs);
      return state.combo.count;
    }

    function getActiveComboCount(nowMs) {
      if (state.combo.count > 0 && (nowMs - state.combo.lastAtMs) < COMBO_WINDOW_MS) {
        return state.combo.count;
      }
      return 0;
    }

    function clearFxStaggerTimers() {
      for (const timer of fxStaggerTimers) {
        clearTimeout(timer);
        transientTimers.delete(timer);
      }
      fxStaggerTimers.clear();
    }

    function clearPendingFxQueue() {
      state.pendingFxQueue.length = 0;
      clearFxStaggerTimers();
    }

    function enqueuePendingFx(pulse) {
      if (!pulse) return;
      if (roll.initialized && !roll.eligible) return;
      if (!isOverviewVisible() || !isDocVisible()) return;
      const motion = getMotionProfile();
      if (!motion.particles && !motion.pop) return;
      const incomingCrit = Boolean(pulse.isCrit || pulse.kind === 'cache-drop');
      while (state.pendingFxQueue.length >= PENDING_FX_QUEUE_MAX) {
        const normalIdx = state.pendingFxQueue.findIndex(item => item && item.kind !== 'cache-drop' && !item.isCrit);
        if (normalIdx >= 0) {
          state.pendingFxQueue.splice(normalIdx, 1);
        } else if (incomingCrit) {
          state.pendingFxQueue.shift();
        } else {
          return;
        }
      }
      state.pendingFxQueue.push(pulse);
      fxQueueSeq++;
    }

    function recordPulse({ kind, deltaTokens = 0, deltaCostUsd = 0, newCount = 1, source = 'fg', model = '', isCrit = false, nowMs = Date.now() }) {
      const isSettlement = kind === 'settle' || kind === 'bg-settle' || kind === 'cache-drop';
      const comboCount = isSettlement && newCount > 0
        ? bumpCombo(nowMs, newCount)
        : getActiveComboCount(nowMs);
      const critFlag = Boolean(isCrit || kind === 'cache-drop');
      if (critFlag) {
        state.cacheDropAlertUntilMs = Math.max(state.cacheDropAlertUntilMs, nowMs + 3000);
      }
      const canRollNow = isOverviewVisible() && isDocVisible() && (!roll.initialized || roll.eligible);
      if (isSettlement && getMotionProfile().particles && canRollNow) {
        const wasInTurbo = roll.turboRemainMs > 0 && nowMs < roll.turboUntilMs;
        const turboDur = critFlag ? 720 : 550;
        roll.turboUntilMs = Math.max(roll.turboUntilMs, nowMs + turboDur);
        roll.turboRemainMs = Math.max(roll.turboRemainMs, turboDur);
        if (deltaTokens > 0) {
          const prevSettle = wasInTurbo && roll.settleDeltaTok > 0 ? roll.settleDeltaTok : 0;
          roll.settleDeltaTok = prevSettle + Math.round(deltaTokens);
          roll.fullTokUntilMs = Math.max(roll.fullTokUntilMs, nowMs + 1600);
          scheduleFullTokCollapse(nowMs);
        }
      }
      const pulse = {
        seq: ++pulseSeq,
        kind,
        deltaTokens,
        deltaCostUsd,
        source,
        model,
        combo: comboCount,
        isCrit: critFlag,
        atMs: nowMs
      };
      state.lastPulse = pulse;
      if (isSettlement) {
        enqueuePendingFx(pulse);
      }
    }

    function normalizeSettledRequest(raw, cid, nowMs) {
      if (!raw || !raw.id) return null;
      const inputTokens = Number(raw.inputTokens) || 0;
      const cacheReadTokens = Number(raw.cacheReadTokens) || 0;
      const outputTokens = Number(raw.outputTokens) || 0;
      const hasValidCost = typeof raw.costUsd === 'number' && Number.isFinite(raw.costUsd);
      const costUsd = hasValidCost ? raw.costUsd : estimateCostClient(raw, state.pricingRates);
      const cacheHitPercent = computeCacheHitPercent({
        cacheHitPercent: raw.cacheHitPercent,
        inputTokens,
        cacheReadTokens
      });
      const isDrop = isCacheDropCrit({ inputTokens, cacheReadTokens, cacheHitPercent });
      const ts = Number.isFinite(raw.timestampMs) ? raw.timestampMs : nowMs;
      return {
        id: String(raw.id),
        conversationId: String(raw.conversationId || cid || ''),
        timestampMs: ts,
        durationMs: Number.isFinite(raw.durationMs) ? raw.durationMs : 0,
        model: String(raw.model || ''),
        role: String(raw.role || ''),
        status: String(raw.status || 'success'),
        error: typeof raw.error === 'string' ? raw.error : '',
        inputTokens,
        cacheReadTokens,
        outputTokens,
        cacheHitPercent,
        costUsd: typeof costUsd === 'number' && Number.isFinite(costUsd) ? costUsd : null,
        accountEmail: typeof raw.accountEmail === 'string' ? raw.accountEmail : '',
        settledAtMs: nowMs,
        _isCacheDrop: isDrop
      };
    }

    function settledChanged(prev, next) {
      if (!prev) return true;
      return prev.inputTokens !== next.inputTokens
        || prev.cacheReadTokens !== next.cacheReadTokens
        || prev.outputTokens !== next.outputTokens
        || prev.costUsd !== next.costUsd
        || prev.status !== next.status
        || prev.error !== next.error
        || prev.accountEmail !== next.accountEmail;
    }

    // ---------- Layer 1: Foreground O(delta) Streaming Estimation ----------

    function scheduleFrozenSweep() {
      if (disposed || frozenSweepTimer !== null) return;
      let soonest = Infinity;
      for (const slot of state.streamsByCid.values()) {
        if (slot.frozenUntilReconciled && Number.isFinite(slot.expiresAtMs)) {
          if (slot.expiresAtMs < soonest) soonest = slot.expiresAtMs;
        }
      }
      if (!Number.isFinite(soonest)) return;
      const delay = Math.max(50, soonest - Date.now() + 20);
      frozenSweepTimer = unrefTimer(setTimeout(() => {
        frozenSweepTimer = null;
        if (disposed) return;
        const now = Date.now();
        let removed = false;
        for (const [cid, slot] of state.streamsByCid.entries()) {
          if (slot.frozenUntilReconciled && now >= slot.expiresAtMs) {
            state.streamsByCid.delete(cid);
            removed = true;
          }
        }
        if (removed) notifyImmediate();
        scheduleFrozenSweep();
      }, delay));
    }

    function extractTargetStreamStep(st, existingSlot) {
      const slice = st?.trajectorySlice;
      const steps = Array.isArray(slice?.stepsInSlice) ? slice.stepsInSlice : null;
      if (!steps || !steps.length) return null;
      const baseIdx = Number(slice?.stepsSlice?.startIndex || 0);
      const turnStart = Number.isInteger(st?.turns?.at(-1)?.startStepIndex)
        ? st.turns.at(-1).startStepIndex
        : baseIdx;
      const minArrayIdx = Math.max(0, turnStart - baseIdx);

      // Prefer the newest active plannerResponse/notifyUser step in the current turn.
      for (let i = steps.length - 1; i >= minArrayIdx; i--) {
        const step = steps[i];
        const c = String(step?.step?.case || '');
        if (c !== 'plannerResponse' && c !== 'notifyUser') continue;
        if (isStepInFlight(step?.status)) {
          return { step, stepIndex: baseIdx + i, stepCase: c, inFlight: true };
        }
      }
      // Fallback: check if the previously tracked step just finished (status 3 / idle).
      if (existingSlot && Number.isInteger(existingSlot.stepIndex)) {
        const idx = existingSlot.stepIndex - baseIdx;
        if (idx >= 0 && idx < steps.length) {
          const step = steps[idx];
          const c = String(step?.step?.case || '');
          if (c === 'plannerResponse' || c === 'notifyUser') {
            return { step, stepIndex: existingSlot.stepIndex, stepCase: c, inFlight: false };
          }
        }
      }
      return null;
    }

    function pickValidModelName(...candidates) {
      for (const v of candidates) {
        if (typeof v !== 'string') continue;
        const clean = v.trim();
        if (clean && !/^\d+$/.test(clean)) return clean;
      }
      return '';
    }

    function resolveStreamModelInfo(st, cid, selectedModel) {
      const slice = st?.trajectorySlice;
      const gens = Array.isArray(slice?.generatorMetadatasInSlice) ? slice.generatorMetadatasInSlice : [];
      const lastGen = gens.length ? gens[gens.length - 1] : null;
      const chatModel = lastGen?.metadata?.case === 'chatModel'
        ? lastGen.metadata.value
        : (lastGen?.chatModel || lastGen?.metadata?.chatModel || null);
      const model = pickValidModelName(
        lastGen?.modelName,
        chatModel?.modelName,
        chatModel?.modelDisplayName,
        chatModel?.model,
        selectedModel?.label,
        state.lastModelByCid.get(cid),
        adapter?.capabilities?.()?.model
      );
      const role = String(lastGen?.role || chatModel?.role || '').trim();
      return { model, role };
    }

    function freezeSlot(slot, nowMs) {
      if (!slot || slot.frozenUntilReconciled) return false;
      if ((slot.estOutputTokens + (slot.carriedOutputTokens || 0)) <= 0) return false;
      slot.frozenUntilReconciled = true;
      slot.frozenAtMs = nowMs;
      slot.expiresAtMs = nowMs + FROZEN_TTL_MS;
      slot.tokPerSec = 0;
      scheduleFrozenSweep();
      return true;
    }

    function scanSlotIncremental(slot, stepCase, val) {
      let hasVisibleOutputGrowth = false;
      let hasThinkingGrowth = false;

      if (stepCase === 'plannerResponse') {
        const respText = (typeof val?.modifiedResponse === 'string' && val.modifiedResponse.length > 0)
          ? val.modifiedResponse
          : (typeof val?.response === 'string' ? val.response : '');
        const thinkText = typeof val?.thinking === 'string' ? val.thinking : '';

        if (respText.length > slot.lastResponseLen) {
          slot.responseWeight += scanWeightedDelta(respText, slot.lastResponseLen);
          hasVisibleOutputGrowth = true;
        } else if (respText.length < slot.lastResponseLen) {
          // Field replaced by shorter text: re-scan only this field; monotonicity is guaranteed via Math.max below.
          slot.responseWeight = scanWeightedDelta(respText, 0);
        }
        slot.lastResponseLen = respText.length;

        if (thinkText.length > slot.lastThinkingLen) {
          slot.thinkingWeight += scanWeightedDelta(thinkText, slot.lastThinkingLen);
          hasThinkingGrowth = true;
        } else if (thinkText.length < slot.lastThinkingLen) {
          slot.thinkingWeight = scanWeightedDelta(thinkText, 0);
        }
        slot.lastThinkingLen = thinkText.length;

        const toolCalls = Array.isArray(val?.toolCalls) ? val.toolCalls : null;
        if (toolCalls && toolCalls.length) {
          let toolDelta = 0;
          for (let i = 0; i < toolCalls.length; i++) {
            const tc = toolCalls[i];
            if (!tc || typeof tc !== 'object') continue;
            const prev = slot.toolLens[i] || { nameLen: 0, argsLen: 0 };
            const nameStr = typeof tc.name === 'string' ? tc.name : '';
            const argsStr = typeof tc.argumentsJson === 'string'
              ? tc.argumentsJson
              : (typeof tc.arguments === 'string' ? tc.arguments : '');
            if (nameStr.length > prev.nameLen) {
              toolDelta += scanWeightedDelta(nameStr, prev.nameLen);
              prev.nameLen = nameStr.length;
              hasVisibleOutputGrowth = true;
            }
            if (argsStr.length > prev.argsLen) {
              toolDelta += scanWeightedDelta(argsStr, prev.argsLen);
              prev.argsLen = argsStr.length;
              hasVisibleOutputGrowth = true;
            }
            slot.toolLens[i] = prev;
          }
          slot.toolWeight += toolDelta;
        }
      } else if (stepCase === 'notifyUser') {
        const msgText = typeof val?.message === 'string' ? val.message : '';
        if (msgText.length > slot.lastMessageLen) {
          slot.messageWeight += scanWeightedDelta(msgText, slot.lastMessageLen);
          hasVisibleOutputGrowth = true;
        } else if (msgText.length < slot.lastMessageLen) {
          slot.messageWeight = scanWeightedDelta(msgText, 0);
        }
        slot.lastMessageLen = msgText.length;
      }

      slot.rawWeighted = slot.responseWeight + slot.thinkingWeight + slot.toolWeight + slot.messageWeight;
      const nextEst = Math.floor(slot.rawWeighted * CONSERVATIVE_FACTOR);
      const prevTokens = slot.estOutputTokens;
      slot.estOutputTokens = Math.max(prevTokens, nextEst);
      return {
        deltaTok: slot.estOutputTokens - prevTokens,
        hasVisibleOutputGrowth,
        hasThinkingGrowth
      };
    }

    function createStreamSlot(cid, stepIndex, model, role, nowMs, carryOut = 0, carryCost = 0) {
      return {
        cid,
        stepIndex,
        model,
        role,
        startedAtMs: nowMs,
        lastTickAtMs: nowMs,
        lastResponseLen: 0,
        lastThinkingLen: 0,
        lastMessageLen: 0,
        responseWeight: 0,
        thinkingWeight: 0,
        toolWeight: 0,
        messageWeight: 0,
        toolLens: [],
        rawWeighted: 0,
        estOutputTokens: 0,
        estCostUsd: 0,
        carriedOutputTokens: carryOut,
        carriedCostUsd: carryCost,
        tokPerSec: 0,
        frozenUntilReconciled: false,
        frozenAtMs: 0,
        expiresAtMs: 0
      };
    }

    function updateActivePhase(cid, { providerRunning, hasVisibleOutputGrowth, model, nowMs }) {
      const prev = state.activePhasesByCid.get(cid) || null;
      if (!providerRunning) {
        if (prev) {
          state.activePhasesByCid.delete(cid);
          return { changed: true, phase: 'idle' };
        }
        return { changed: false, phase: 'idle' };
      }
      const startedAtMs = prev ? prev.startedAtMs : nowMs;
      const lastOutputAtMs = hasVisibleOutputGrowth ? nowMs : (prev ? prev.lastOutputAtMs : 0);
      const nextPhase = lastOutputAtMs > 0 && (nowMs - lastOutputAtMs) < STREAM_IDLE_TO_THINK_MS
        ? 'streaming'
        : 'thinking';
      const nextModel = model || (prev ? prev.model : '');
      const changed = !prev || prev.phase !== nextPhase;
      state.activePhasesByCid.set(cid, {
        phase: nextPhase,
        startedAtMs,
        lastOutputAtMs,
        model: nextModel
      });
      return { changed, phase: nextPhase };
    }

    function handleProviderChange(entry) {
      if (disposed || !isActive() || !isRollingMode()) return;
      const provider = entry?.provider;
      if (!provider || typeof provider.getState !== 'function') return;
      let st;
      try { st = provider.getState(); } catch { return; }
      if (!st || typeof st !== 'object') return;
      const cid = String(st.conversationId || entry.conversationId || '').trim();
      if (!cid) return;
      if (!entry.conversationId) entry.conversationId = cid;

      const nowMs = Date.now();
      const existing = state.streamsByCid.get(cid) || null;
      const target = extractTargetStreamStep(st, existing);
      const providerRunning = isProviderRunning(st.status);
      const { model, role } = resolveStreamModelInfo(st, cid, entry.selectedModel);

      if (!target) {
        const phaseRes = updateActivePhase(cid, {
          providerRunning,
          hasVisibleOutputGrowth: false,
          model,
          nowMs
        });
        let froze = false;
        if (existing && !providerRunning) {
          froze = freezeSlot(existing, nowMs);
        }
        if (phaseRes.changed || froze) notifyImmediate();
        if (providerRunning) ensureRafRunning();
        return;
      }

      let slot = existing;
      if (!slot || slot.stepIndex !== target.stepIndex) {
        if (!target.inFlight) {
          const phaseRes = updateActivePhase(cid, {
            providerRunning,
            hasVisibleOutputGrowth: false,
            model,
            nowMs
          });
          const froze = existing ? freezeSlot(existing, nowMs) : false;
          if (phaseRes.changed || froze) notifyImmediate();
          if (providerRunning) ensureRafRunning();
          return;
        }
        const carryOut = existing ? (existing.estOutputTokens + (existing.carriedOutputTokens || 0)) : 0;
        const carryCost = existing ? (existing.estCostUsd + (existing.carriedCostUsd || 0)) : 0;
        slot = createStreamSlot(cid, target.stepIndex, model, role, nowMs, carryOut, carryCost);
        state.streamsByCid.set(cid, slot);
      } else {
        if (model) slot.model = model;
        if (role) slot.role = role;
      }

      const prevCost = slot.estCostUsd;
      const scan = scanSlotIncremental(slot, target.stepCase, target.step?.step?.value || {});
      const deltaTok = scan.deltaTok;
      const activeRate = resolveRate(slot.model, slot.role, state.pricingRates, nowMs);
      const nextCost = activeRate ? (slot.estOutputTokens * activeRate.output) / 1e6 : 0;
      slot.estCostUsd = Math.max(prevCost, nextCost);
      const deltaCost = Math.max(0, slot.estCostUsd - prevCost);

      if (deltaTok > 0) {
        const dtSec = Math.max(0.02, (nowMs - slot.lastTickAtMs) / 1000);
        const instRate = Math.min(2000, deltaTok / dtSec);
        const alpha = 1 - Math.exp(-dtSec / 1.2);
        slot.tokPerSec = slot.tokPerSec > 0
          ? (slot.tokPerSec * (1 - alpha) + instRate * alpha)
          : instRate;
        slot.lastTickAtMs = nowMs;
      }

      const phaseRes = updateActivePhase(cid, {
        providerRunning,
        hasVisibleOutputGrowth: providerRunning && target.inFlight && scan.hasVisibleOutputGrowth,
        model: slot.model || model,
        nowMs
      });

      const stepFinished = !target.inFlight || !providerRunning;
      if (stepFinished) {
        const froze = freezeSlot(slot, nowMs);
        if (froze || phaseRes.changed) {
          notifyImmediate();
        } else if (deltaTok > 0 || deltaCost > 0) {
          notifyStreamThrottled();
        }
        if (providerRunning) ensureRafRunning();
        return;
      }

      slot.frozenUntilReconciled = false;
      slot.expiresAtMs = 0;

      if (deltaTok > 0 || deltaCost > 0) {
        recordPulse({
          kind: 'tick',
          deltaTokens: deltaTok,
          deltaCostUsd: deltaCost,
          source: 'fg-stream',
          model: slot.model,
          isCrit: false,
          nowMs
        });
        if (phaseRes.changed) notifyImmediate();
        else notifyStreamThrottled();
        ensureRafRunning();
      } else if (phaseRes.changed) {
        notifyImmediate();
        ensureRafRunning();
      } else if (providerRunning) {
        ensureRafRunning();
      }
    }

    function unsubscribeAllProviders() {
      for (const rec of providerUnsubs.values()) {
        try {
          if (typeof rec.unsub === 'function') rec.unsub();
          else if (typeof rec.unsub?.dispose === 'function') rec.unsub.dispose();
        } catch {}
      }
      providerUnsubs.clear();
      mountedProviderCids.clear();
    }

    function syncMountedProviders() {
      if (disposed || !isActive() || !isRollingMode()) {
        unsubscribeAllProviders();
        const hadLive = state.streamsByCid.size > 0 || state.activePhasesByCid.size > 0;
        if (hadLive) {
          state.streamsByCid.clear();
          state.activePhasesByCid.clear();
          notifyImmediate();
        }
        return;
      }
      if (typeof adapter?.mountedAgentProviders !== 'function') return;
      let list;
      try { list = adapter.mountedAgentProviders(); } catch { list = []; }
      if (!Array.isArray(list)) list = [];

      const activeProviders = new Set();
      mountedProviderCids.clear();
      const newlyMounted = [];
      const toRecheck = [];

      for (const item of list) {
        if (!item || !item.provider || typeof item.provider.onDidChange !== 'function') continue;
        activeProviders.add(item.provider);
        const itemCid = String(item.conversationId || '').trim();
        if (itemCid) mountedProviderCids.add(itemCid);

        const existing = providerUnsubs.get(item.provider);
        if (existing) {
          existing.entry.conversationId = itemCid || existing.entry.conversationId;
          existing.entry.selectedModel = item.selectedModel || existing.entry.selectedModel;
          const checkCid = existing.entry.conversationId;
          if (checkCid) mountedProviderCids.add(checkCid);
          if (checkCid && state.activePhasesByCid.has(checkCid)) {
            toRecheck.push(existing.entry);
          }
          continue;
        }
        const entry = {
          conversationId: itemCid,
          provider: item.provider,
          selectedModel: item.selectedModel || null
        };
        let unsub = null;
        try {
          unsub = item.provider.onDidChange(() => handleProviderChange(entry));
        } catch {}
        providerUnsubs.set(item.provider, { entry, unsub });
        newlyMounted.push(entry);
      }

      let removedPhase = false;
      const nowMs = Date.now();
      for (const [prov, rec] of [...providerUnsubs.entries()]) {
        if (!activeProviders.has(prov)) {
          try {
            if (typeof rec.unsub === 'function') rec.unsub();
            else if (typeof rec.unsub?.dispose === 'function') rec.unsub.dispose();
          } catch {}
          providerUnsubs.delete(prov);
          const cid = rec.entry?.conversationId;
          if (cid && !mountedProviderCids.has(cid)) {
            if (state.activePhasesByCid.delete(cid)) removedPhase = true;
            const slot = state.streamsByCid.get(cid);
            if (slot) freezeSlot(slot, nowMs);
          }
        }
      }

      if (removedPhase) notifyImmediate();

      // Immediately scan newly mounted providers on first frame & recheck active phases to never miss stop events.
      for (const entry of newlyMounted) {
        handleProviderChange(entry);
      }
      for (const entry of toRecheck) {
        handleProviderChange(entry);
      }
    }

    function ensureProviderPollTimer() {
      const bgSyncEnabled = getOptions().liveBurnBackgroundSync !== false && !isSsh();
      const needProviderPoll = isOverviewVisible() && isRollingMode() && typeof adapter?.mountedAgentProviders === 'function';
      const needStoreLazyAttach = bgSyncEnabled && !storeUnsub && typeof adapter?.store === 'function';
      const needBgCountRefresh = bgSyncEnabled && Boolean(storeUnsub) && isOverviewVisible();
      const shouldPoll = isActive() && isDocVisible() && (needProviderPoll || needStoreLazyAttach || needBgCountRefresh);
      if (!shouldPoll) {
        if (providerPollTimer !== null) {
          clearInterval(providerPollTimer);
          providerPollTimer = null;
        }
        return;
      }
      if (providerPollTimer === null) {
        providerPollTimer = unrefTimer(setInterval(() => {
          if (disposed || !isDocVisible()) return;
          if (isRollingMode()) syncMountedProviders();
          if (getOptions().liveBurnBackgroundSync !== false && !isSsh()) {
            if (!storeUnsub) {
              attachReduxStore();
              if (storeUnsub) ensureProviderPollTimer();
            } else {
              refreshActiveBgCount();
            }
          }
        }, PROVIDER_POLL_MS));
      }
    }

    // ---------- Shared Exact Settlement Ledger Helpers ----------

    function createSettledBatchAcc() {
      return {
        changed: false,
        hasScopedPulse: false,
        newSettledCount: 0,
        totalDeltaTok: 0,
        totalDeltaCost: 0,
        anyCacheDrop: false,
        lastModel: '',
        matchedSlotSettlement: false
      };
    }

    function applySettledRequests(acc, requests, cid, nowMs, slot = null) {
      for (const raw of requests) {
        if (!raw || !raw.id) continue;
        const id = String(raw.id);
        if (state.baseRequestIds.has(id)) continue;
        if (state.seenHistoricalIds.has(id)) {
          rememberHistoricalId(id);
          continue;
        }
        if (!state.settledById.has(id) && isHistoricalRequest(raw)) {
          rememberHistoricalId(id);
          continue;
        }

        const normalized = normalizeSettledRequest(raw, cid, nowMs);
        if (!normalized) continue;
        const prev = state.settledById.get(id) || null;
        if (!settledChanged(prev, normalized)) continue;

        const prevTok = prev ? (prev.inputTokens + prev.cacheReadTokens + prev.outputTokens) : 0;
        const nextTok = normalized.inputTokens + normalized.cacheReadTokens + normalized.outputTokens;
        const prevCost = prev && Number.isFinite(prev.costUsd) ? prev.costUsd : 0;
        const nextCost = Number.isFinite(normalized.costUsd) ? normalized.costUsd : 0;

        if (prev) normalized.settledAtMs = prev.settledAtMs;
        putSettled(id, normalized);
        acc.changed = true;

        if (matchesActivePulseScope(normalized, nowMs)) {
          acc.hasScopedPulse = true;
          if (!prev) acc.newSettledCount++;
          acc.totalDeltaTok += Math.max(0, nextTok - prevTok);
          acc.totalDeltaCost += Math.max(0, nextCost - prevCost);
          if (!prev && normalized._isCacheDrop) acc.anyCacheDrop = true;
          if (normalized.model) acc.lastModel = normalized.model;
        }
        if (slot) {
          const inWindow = !Number.isFinite(raw.timestampMs) || normalized.timestampMs >= slot.startedAtMs - 5000;
          if ((!prev && (slot.frozenUntilReconciled || inWindow)) || (prev && slot.frozenUntilReconciled && inWindow)) {
            acc.matchedSlotSettlement = true;
          }
        }
      }
    }

    function commitSettledBatch(acc, normalKind, source, nowMs) {
      if (!acc.changed) return;
      if (acc.hasScopedPulse && (acc.totalDeltaTok > 0 || acc.totalDeltaCost > 0 || acc.anyCacheDrop)) {
        recordPulse({
          kind: acc.anyCacheDrop ? 'cache-drop' : normalKind,
          deltaTokens: acc.totalDeltaTok,
          deltaCostUsd: acc.totalDeltaCost,
          newCount: acc.newSettledCount,
          source,
          model: acc.lastModel,
          isCrit: acc.anyCacheDrop,
          nowMs
        });
      }
      notifyImmediate();
    }

    // ---------- Layer 2A: Foreground Exact Settlement ----------

    function ingestState(cid, value) {
      if (disposed || !cid || !value || typeof value !== 'object') return;
      if (value._degraded === true || value.unchanged === true) return;
      const cleanCid = String(cid).trim();
      if (!cleanCid) return;

      if (typeof value.modelName === 'string' && value.modelName.trim()) {
        setModelLru(cleanCid, value.modelName.trim());
      }

      if (!isActive()) return;
      if (!Array.isArray(value.requests)) return;
      const nowMs = Date.now();
      const acc = createSettledBatchAcc();
      const slot = state.streamsByCid.get(cleanCid) || null;
      applySettledRequests(acc, value.requests, cleanCid, nowMs, slot);

      // Atomically remove layer-1 stream slot when exact settlement lands for this cid.
      if (slot && acc.matchedSlotSettlement) {
        state.streamsByCid.delete(cleanCid);
        acc.changed = true;
      }

      commitSettledBatch(acc, 'settle', 'fg', nowMs);
    }

    // ---------- Layer 2B: Background & Subagent Redux + Single-DB Delta RPC ----------

    function canRunBackgroundSync() {
      if (!isActive()) return false;
      if (getOptions().liveBurnBackgroundSync === false) return false;
      if (isSsh()) return false;
      if (!isOverviewVisible()) return false;
      if (!isDocVisible()) return false;
      if (!requestFn) return false;
      return true;
    }

    function enqueueDirtyCid(cid) {
      if (!VALID_CID_RE.test(cid)) return;
      state.dirtyCids.delete(cid);
      state.dirtyCids.add(cid);
      while (state.dirtyCids.size > DIRTY_MAX_ITEMS) {
        const oldest = state.dirtyCids.keys().next().value;
        if (oldest === undefined) break;
        state.dirtyCids.delete(oldest);
      }
    }

    function scheduleDeltaBatch(delayMs = DELTA_BATCH_MS) {
      if (disposed || !canRunBackgroundSync() || state.dirtyCids.size === 0) return;
      if (deltaBatchTimer !== null) return;
      deltaBatchTimer = unrefTimer(setTimeout(() => {
        deltaBatchTimer = null;
        void flushDeltaBatch();
      }, delayMs));
    }

    function scheduleLockedRetry(cid) {
      if (disposed) return;
      const attempts = state.retryCounts.get(cid) || 0;
      if (attempts >= LOCKED_RETRY_MAX) {
        state.retryCounts.delete(cid);
        return;
      }
      state.retryCounts.set(cid, attempts + 1);
      const prevTimer = retryTimers.get(cid);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = unrefTimer(setTimeout(() => {
        retryTimers.delete(cid);
        if (disposed) return;
        enqueueDirtyCid(cid);
        scheduleDeltaBatch(0);
      }, LOCKED_RETRY_DELAY_MS));
      retryTimers.set(cid, timer);
    }

    async function flushDeltaBatch() {
      if (disposed || state.deltaInFlight || !canRunBackgroundSync() || state.dirtyCids.size === 0) return;
      const batch = [];
      for (const cid of [...state.dirtyCids]) {
        state.dirtyCids.delete(cid);
        batch.push(cid);
        if (batch.length >= DELTA_BATCH_LIMIT) break;
      }
      if (!batch.length) return;

      const stamps = {};
      for (const cid of batch) {
        const stamp = state.dbStampsByCid.get(cid);
        if (stamp) stamps[cid] = stamp;
      }
      const sinceMs = state.baseUpdatedAtMs > 0
        ? Math.max(0, state.baseUpdatedAtMs - 5000)
        : Math.max(0, engineStartedAtMs - 3000);

      state.deltaInFlight = true;
      try {
        const res = await requestFn('liveBurn.sessionDelta', {
          conversationIds: batch,
          stamps,
          sinceMs
        });
        if (disposed || !res || typeof res !== 'object') return;
        if (res.remoteSkipped) return;

        const nowMs = Date.now();
        const acc = createSettledBatchAcc();

        const items = res.items && typeof res.items === 'object' ? res.items : {};
        for (const [cid, payload] of Object.entries(items)) {
          if (!payload || typeof payload !== 'object') continue;
          if (typeof payload.stamp === 'string' && payload.stamp) {
            state.dbStampsByCid.set(cid, payload.stamp);
          }
          state.retryCounts.delete(cid);
          if (payload.unchanged || !Array.isArray(payload.requests)) continue;

          const bgSlot = cid !== getCurrentId() ? (state.streamsByCid.get(cid) || null) : null;
          acc.matchedSlotSettlement = false;
          applySettledRequests(acc, payload.requests, cid, nowMs, bgSlot);
          // Only clear stream slot when an exact settlement actually landed for this background cid.
          if (bgSlot && acc.matchedSlotSettlement) {
            state.streamsByCid.delete(cid);
            acc.changed = true;
          }
        }

        if (Array.isArray(res.locked)) {
          for (const lockedCid of res.locked) {
            if (typeof lockedCid === 'string' && VALID_CID_RE.test(lockedCid)) {
              scheduleLockedRetry(lockedCid);
            }
          }
        }

        commitSettledBatch(acc, 'bg-settle', 'bg', nowMs);
      } catch {
        // Silent failure: layer 4 (60s dashboard) reconciles safely.
      } finally {
        state.deltaInFlight = false;
        if (!disposed && state.dirtyCids.size > 0 && canRunBackgroundSync()) {
          scheduleDeltaBatch(DELTA_BATCH_MS);
        }
      }
    }

    function readSummaryMeta(summary) {
      const killed = summary?.killed === true;
      const stepCount = Number(summary?.stepCount || 0);
      const running = !killed && Boolean(
        isProviderRunning(summary?.status)
        || summary?.notFullyIdle === true
        || summary?.hasRunningSubagents === true
        || (Number(summary?.backgroundTaskCount) || 0) > 0
        || (Array.isArray(summary?.waitingSteps) && summary.waitingSteps.length > 0)
      );
      const lastModifiedSec = formatSummaryTimestamp(summary?.lastModifiedTime ?? summary?.lastModifiedSec ?? summary?.updatedAt);
      return { stepCount, running, killed, lastModifiedSec };
    }

    function readTrajectorySummaryMaps(store) {
      const traj = store?.getState?.()?.trajectorySummaries;
      const summaries = traj?.summaries && typeof traj.summaries === 'object' ? traj.summaries : null;
      const extSummaries = traj?.externalSummaries && typeof traj.externalSummaries === 'object' ? traj.externalSummaries : null;
      return { summaries, extSummaries };
    }

    function iterateMergedSummaries(summaries, extSummaries, visitor) {
      const seen = new Set();
      if (summaries) {
        for (const [cid, summary] of Object.entries(summaries)) {
          if (!summary || typeof summary !== 'object' || !VALID_CID_RE.test(cid)) continue;
          seen.add(cid);
          visitor(cid, summary);
        }
      }
      if (extSummaries) {
        for (const [cid, summary] of Object.entries(extSummaries)) {
          if (seen.has(cid) || !summary || typeof summary !== 'object' || !VALID_CID_RE.test(cid)) continue;
          seen.add(cid);
          visitor(cid, summary);
        }
      }
    }

    function setActiveBgCount(nextCount) {
      const clean = Math.max(0, Number(nextCount) || 0);
      if (state.activeBgCount === clean) return false;
      state.activeBgCount = clean;
      notifyImmediate();
      if (clean > 0) ensureRafRunning();
      return true;
    }

    function refreshActiveBgCount() {
      if (disposed || !isActive() || getOptions().liveBurnBackgroundSync === false || isSsh()) {
        setActiveBgCount(0);
        return;
      }
      const store = adapter?.store?.();
      const { summaries, extSummaries } = readTrajectorySummaryMaps(store);
      if (!summaries && !extSummaries) {
        setActiveBgCount(0);
        return;
      }
      const fgCid = getCurrentId();
      let bgCount = 0;
      iterateMergedSummaries(summaries, extSummaries, (cid, summary) => {
        if (cid === fgCid) return;
        const meta = readSummaryMeta(summary);
        if (meta.running) bgCount++;
      });
      setActiveBgCount(bgCount);
    }

    function scanSummariesDiff() {
      if (disposed || !isActive() || getOptions().liveBurnBackgroundSync === false || isSsh()) {
        setActiveBgCount(0);
        return;
      }
      const store = adapter?.store?.();
      const { summaries, extSummaries } = readTrajectorySummaryMaps(store);
      if (!summaries && !extSummaries) {
        setActiveBgCount(0);
        return;
      }

      const fgCid = getCurrentId();
      let enqueued = false;
      let bgCount = 0;

      iterateMergedSummaries(summaries, extSummaries, (cid, summary) => {
        const next = readSummaryMeta(summary);
        const prev = state.summaryBaseline.get(cid);
        state.summaryBaseline.set(cid, next);

        if (cid !== fgCid && next.running) {
          bgCount++;
        }

        if (!baselineInitialized) return;

        const changed = prev
          ? (
              next.stepCount > prev.stepCount
              || (prev.running && !next.running)
              || ((prev.running || next.running) && next.lastModifiedSec > prev.lastModifiedSec)
            )
          : (next.stepCount > 0 && next.lastModifiedSec * 1000 >= engineStartedAtMs - 10000);
        if (!changed) return;

        // Exclude foreground conversations actively synced via layer 2A.
        if (cid === fgCid) return;
        if (state.streamsByCid.has(cid) && mountedProviderCids.has(cid)) return;

        enqueueDirtyCid(cid);
        enqueued = true;
      });

      setActiveBgCount(bgCount);

      if (enqueued && canRunBackgroundSync()) {
        scheduleDeltaBatch(DELTA_BATCH_MS);
      }
    }

    function onReduxStoreUpdate() {
      if (disposed) return;
      const store = adapter?.store?.();
      const { summaries, extSummaries } = readTrajectorySummaryMaps(store);
      // Zero-overhead fast path (< 0.005ms when both summaries and externalSummaries references are unchanged).
      if (summaries === lastSummariesRef && extSummaries === lastExtSummariesRef) return;
      lastSummariesRef = summaries;
      lastExtSummariesRef = extSummaries;
      if (!summaries && !extSummaries) {
        setActiveBgCount(0);
        return;
      }

      if (!baselineInitialized) {
        const fgCid = getCurrentId();
        let bgCount = 0;
        iterateMergedSummaries(summaries, extSummaries, (cid, summary) => {
          const meta = readSummaryMeta(summary);
          state.summaryBaseline.set(cid, meta);
          if (cid !== fgCid && meta.running) bgCount++;
        });
        baselineInitialized = true;
        if (isActive() && getOptions().liveBurnBackgroundSync !== false && !isSsh()) {
          setActiveBgCount(bgCount);
        }
        return;
      }

      if (!isActive() || getOptions().liveBurnBackgroundSync === false || isSsh()) return;
      if (reduxDebounceTimer !== null) clearTimeout(reduxDebounceTimer);
      reduxDebounceTimer = unrefTimer(setTimeout(() => {
        reduxDebounceTimer = null;
        scanSummariesDiff();
      }, REDUX_DEBOUNCE_MS));
    }

    function attachReduxStore() {
      if (disposed || storeUnsub) return;
      const store = adapter?.store?.();
      if (!store || typeof store.subscribe !== 'function') return;
      // Seed initial baseline synchronously without triggering any RPC.
      try {
        const { summaries, extSummaries } = readTrajectorySummaryMaps(store);
        if (summaries || extSummaries) {
          lastSummariesRef = summaries;
          lastExtSummariesRef = extSummaries;
          const fgCid = getCurrentId();
          let bgCount = 0;
          iterateMergedSummaries(summaries, extSummaries, (cid, summary) => {
            const meta = readSummaryMeta(summary);
            state.summaryBaseline.set(cid, meta);
            if (cid !== fgCid && meta.running) bgCount++;
          });
          baselineInitialized = true;
          if (isActive() && getOptions().liveBurnBackgroundSync !== false && !isSsh() && bgCount !== state.activeBgCount) {
            state.activeBgCount = bgCount;
            if (overviewVisibleCount > 0) {
              notifyImmediate();
              if (bgCount > 0) ensureRafRunning();
            }
          }
        }
      } catch {}
      try {
        storeUnsub = store.subscribe(onReduxStoreUpdate);
      } catch {}
    }

    function maybeCatchUpBackgroundDelta() {
      if (!canRunBackgroundSync() || state.dirtyCids.size === 0) return;
      const age = state.baseUpdatedAtMs > 0 ? (Date.now() - state.baseUpdatedAtMs) : 0;
      if (age < CATCHUP_DASH_WINDOW_MS) {
        scheduleDeltaBatch(0);
      }
    }

    // ---------- Layer 4: Dashboard Reconciliation ----------

    function ingestDashboard(dash) {
      if (disposed || !dash || typeof dash !== 'object') return;
      // Ignore degraded dashboard snapshots to preserve settled deltas and base anchors.
      if (dash._degraded === true) return;

      const prevBaseIds = state.baseRequestIds;
      const nextBaseIds = new Set();
      let changed = false;
      if (Array.isArray(dash.requests)) {
        for (const r of dash.requests) {
          if (!r || !r.id) continue;
          const id = String(r.id);
          nextBaseIds.add(id);
          // If layer 4 reconciles a brand-new request before layer 2A arrives, clear its matching stream slot atomically.
          if (!prevBaseIds.has(id) && r.conversationId && state.streamsByCid.has(r.conversationId)) {
            const slot = state.streamsByCid.get(r.conversationId);
            if (!Number.isFinite(r.timestampMs) || r.timestampMs >= slot.startedAtMs - 5000) {
              state.streamsByCid.delete(r.conversationId);
              changed = true;
            }
          }
        }
      }
      state.baseRequestIds = nextBaseIds;
      state.baseUpdatedAtMs = Number.isFinite(dash.updatedAtMs) ? dash.updatedAtMs : Date.now();
      let ratesUpdated = false;
      if (Array.isArray(dash.pricing?.rates) && dash.pricing.rates.length > 0) {
        state.pricingRates = dash.pricing.rates;
        ratesUpdated = true;
      }

      const staleCutoff = state.baseUpdatedAtMs - STALE_SETTLED_MS;
      for (const [id, entry] of [...state.settledById.entries()]) {
        if (nextBaseIds.has(id) || (entry && entry.settledAtMs < staleCutoff)) {
          state.settledById.delete(id);
          changed = true;
        } else if (ratesUpdated && entry && entry.costUsd == null) {
          const repriced = estimateCostClient(entry, state.pricingRates);
          if (typeof repriced === 'number' && Number.isFinite(repriced)) {
            entry.costUsd = repriced;
            changed = true;
          }
        }
      }

      if (changed) notifyImmediate();
    }

    // ---------- Shared rAF + 60fps Direct-DOM Roller + Zero-GC Canvas Particle Pool ----------

    const particlePool = Array.from({ length: PARTICLE_POOL_CAP }, () => ({
      active: false,
      kind: 'spark',
      mode: 'stream',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      gravity: 250,
      drag: 0.96,
      size: 2.2,
      life: 0,
      maxLife: 0.6,
      color: '#22D3EE',
      coreColor: '#FFFFFF',
      phase: 0
    }));
    let activeParticleCount = 0;
    let rafId = 0;
    let inRafLoop = false;
    let lastRafMs = 0;
    let lastDrawMs = 0;
    let streamSparkAccumMs = 0;
    let streamPulseAccumMs = 0;
    let thinkSparkAccumMs = 0;
    let thinkClockAccumMs = 0;
    let lastThinkClockText = '';
    let thinkLabelBase = uiText('思考', 'Think');
    let bgSparkAccumMs = 0;
    let thinkAnchorToggle = 0;
    let lastObservedRafPhase = 'idle';
    let canvasEl = null;
    let canvasCtx = null;
    let stageEl = null;
    let canvasWidth = 0;
    let canvasHeight = 0;
    let canvasDpr = 1;
    let resizeObserver = null;
    let resizeListenerBound = false;
    let themeObserver = null;
    const domAnchors = {
      valReq: null,
      valTok: null,
      valCost: null,
      reqMain: null,
      tokMain: null,
      tokDelta: null,
      costMain: null,
      costMicro: null,
      thinkClock: null,
      cardReq: null,
      cardTok: null,
      cardCost: null
    };
    const transientTimers = new Set();
    const fxStaggerTimers = new Set();
    const activeFloatBadges = [];
    let settleFxGuardUntilMs = 0;

    const DARK_PALETTE = {
      tone: 'dark',
      cyan: '#22D3EE',
      purple: '#C084FC',
      gold: '#FBBF24',
      crimson: '#FB7185',
      emerald: '#34D399',
      core: '#FFFFFF',
      haloAlpha: 0.30,
      starHaloAlpha: 0.32,
      streamColors: ['#22D3EE', '#38BDF8', '#7DD3FC'],
      thinkColors: ['#C084FC', '#818CF8'],
      settleColors: ['#FBBF24', '#FCD34D', '#22D3EE'],
      critColors: ['#FB7185', '#F43F5E', '#FBBF24'],
      coreByMode: {
        stream: '#FFFFFF',
        think: '#FFFFFF',
        settle: '#FFFFFF',
        crit: '#FFFFFF'
      }
    };
    const LIGHT_PALETTE = {
      tone: 'light',
      cyan: '#0284C7',
      purple: '#7C3AED',
      gold: '#D97706',
      crimson: '#E11D48',
      emerald: '#059669',
      core: '#075985',
      haloAlpha: 0.36,
      starHaloAlpha: 0.38,
      streamColors: ['#0284C7', '#0EA5E9', '#0369A1'],
      thinkColors: ['#7C3AED', '#6366F1'],
      settleColors: ['#D97706', '#F59E0B', '#0284C7'],
      critColors: ['#E11D48', '#F43F5E', '#D97706'],
      coreByMode: {
        stream: '#075985',
        think: '#4C1D95',
        settle: '#92400E',
        crit: '#9F1239'
      }
    };
    let palette = { ...DARK_PALETTE };

    function isLightTheme() {
      const root = doc?.documentElement;
      if (!root) return false;
      if (root.classList?.contains('light')) return true;
      if (root.classList?.contains('dark')) return false;
      const dt = String(root.getAttribute?.('data-theme') || '').toLowerCase();
      if (dt === 'light') return true;
      if (dt === 'dark') return false;
      try {
        const bg = win?.getComputedStyle?.(stageEl || doc.body || root)?.backgroundColor || '';
        const m = bg.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/i);
        if (m && (m[4] === undefined || Number(m[4]) > 0.2)) {
          const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
          return lum > 0.55;
        }
      } catch {}
      try {
        return !(win?.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
      } catch {
        return false;
      }
    }

    function syncThemePalette() {
      if (disposed) return;
      const light = isLightTheme();
      palette = light ? { ...LIGHT_PALETTE } : { ...DARK_PALETTE };
      if (stageEl?.dataset) {
        stageEl.dataset.themeTone = light ? 'light' : 'dark';
      }
    }

    function formatFloatCostDelta(usdDelta) {
      const opts = getOptions();
      const isCny = opts.currency === 'CNY';
      const rate = isCny ? getCnyRate() : 1;
      const sym = isCny ? '¥' : '$';
      const val = Math.max(0, (Number(usdDelta) || 0) * rate);
      if (val >= 1) return `+${sym}${val.toFixed(2)}`;
      if (val >= 0.01) return `+${sym}${val.toFixed(3)}`;
      return `+${sym}${val.toFixed(4)}`;
    }

    function resizeCanvas() {
      if (!canvasEl || !stageEl || !canvasCtx) return;
      const rect = stageEl.getBoundingClientRect?.();
      if (!rect) return;
      const nextW = Math.max(1, Math.round((rect.width || 0) + CANVAS_BLEED_PX * 2));
      const nextH = Math.max(1, Math.round((rect.height || 0) + CANVAS_BLEED_PX * 2));
      const nextDpr = Math.min(Number(win?.devicePixelRatio) || 1, 2);
      const nextPxW = Math.round(nextW * nextDpr);
      const nextPxH = Math.round(nextH * nextDpr);
      if (
        canvasEl.width === nextPxW
        && canvasEl.height === nextPxH
        && canvasWidth === nextW
        && canvasHeight === nextH
        && canvasDpr === nextDpr
      ) {
        return;
      }
      canvasWidth = nextW;
      canvasHeight = nextH;
      canvasDpr = nextDpr;
      canvasEl.width = nextPxW;
      canvasEl.height = nextPxH;
      canvasCtx.setTransform?.(canvasDpr, 0, 0, canvasDpr, 0, 0);
      if (activeParticleCount > 0) {
        drawParticlesOnly(PARTICLE_POOL_CAP);
      }
    }

    function getStageAnchorPoint(el) {
      if (!el || !stageEl || typeof el.getBoundingClientRect !== 'function' || typeof stageEl.getBoundingClientRect !== 'function') {
        return {
          x: Math.max(0, canvasWidth * 0.5 - CANVAS_BLEED_PX),
          y: Math.max(0, canvasHeight * 0.5 - CANVAS_BLEED_PX)
        };
      }
      const sRect = stageEl.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      return {
        x: eRect.left - sRect.left + Math.min(eRect.width * 0.62, 126),
        y: eRect.top - sRect.top + eRect.height * 0.5
      };
    }

    function getAnchorPoint(el) {
      if (!el || !stageEl || typeof el.getBoundingClientRect !== 'function' || typeof stageEl.getBoundingClientRect !== 'function') {
        return { x: canvasWidth * 0.5, y: canvasHeight * 0.5 };
      }
      const pt = getStageAnchorPoint(el);
      return {
        x: pt.x + CANVAS_BLEED_PX,
        y: pt.y + CANVAS_BLEED_PX
      };
    }

    function clearFloatBadges() {
      while (activeFloatBadges.length) {
        const item = activeFloatBadges.pop();
        if (item.timer) {
          clearTimeout(item.timer);
          transientTimers.delete(item.timer);
        }
        try { item.el?.remove?.(); } catch {}
      }
    }

    function spawnFloatBadge(cardEl, textLabel, tone = 'settle', slotKey) {
      const motion = getMotionProfile();
      if (!motion.particles || !textLabel || !doc?.createElement) return;
      if (!isOverviewVisible() || !isDocVisible()) return;
      const resolvedCard = cardEl === domAnchors.valTok
        ? domAnchors.cardTok
        : cardEl === domAnchors.valCost
          ? domAnchors.cardCost
          : cardEl === domAnchors.valReq
            ? domAnchors.cardReq
            : cardEl;
      const hostEl = (resolvedCard && typeof resolvedCard.appendChild === 'function')
        ? resolvedCard
        : stageEl;
      if (!hostEl || typeof hostEl.appendChild !== 'function') return;

      const resolvedSlot = slotKey
        || (resolvedCard && resolvedCard === domAnchors.cardTok ? 'tok'
          : resolvedCard && resolvedCard === domAnchors.cardCost ? 'cost'
          : resolvedCard && resolvedCard === domAnchors.cardReq ? 'req'
          : resolvedCard || 'default');

      // Single-badge deduplication per card/slot: remove any existing badge on the same card immediately.
      for (let i = activeFloatBadges.length - 1; i >= 0; i--) {
        const prev = activeFloatBadges[i];
        if (prev.slotKey === resolvedSlot || (resolvedCard && prev.hostEl === resolvedCard)) {
          activeFloatBadges.splice(i, 1);
          if (prev.timer) {
            clearTimeout(prev.timer);
            transientTimers.delete(prev.timer);
          }
          try { prev.el?.remove?.(); } catch {}
        }
      }

      while (activeFloatBadges.length >= FLOAT_BADGE_MAX) {
        const [evicted] = activeFloatBadges.splice(0, 1);
        if (evicted?.timer) {
          clearTimeout(evicted.timer);
          transientTimers.delete(evicted.timer);
        }
        try { evicted?.el?.remove?.(); } catch {}
      }

      const badge = doc.createElement('div');
      badge.className = 'agy-lb-float';
      if (badge.dataset) badge.dataset.tone = tone;
      badge.textContent = textLabel;
      hostEl.appendChild(badge);
      const record = { el: badge, hostEl, slotKey: resolvedSlot, timer: null, tone };
      const cleanup = () => {
        if (record.timer) {
          clearTimeout(record.timer);
          transientTimers.delete(record.timer);
          record.timer = null;
        }
        const idx = activeFloatBadges.indexOf(record);
        if (idx >= 0) activeFloatBadges.splice(idx, 1);
        try { badge.remove?.(); } catch {}
      };
      record.timer = unrefTimer(setTimeout(cleanup, 960));
      transientTimers.add(record.timer);
      activeFloatBadges.push(record);
      badge.addEventListener?.('animationend', cleanup, { once: true });
    }

    function getParticleZoneBounds(mode, motion) {
      const isProtected = mode === 'settle' || mode === 'crit';
      const isSubtle = motion?.tier === 'subtle';
      if (isProtected) {
        return {
          isProtected: true,
          start: 0,
          end: isSubtle ? SUBTLE_PROTECTED_CAP : PROTECTED_PARTICLE_CAP
        };
      }
      return {
        isProtected: false,
        start: PROTECTED_PARTICLE_CAP,
        end: PROTECTED_PARTICLE_CAP + (isSubtle ? SUBTLE_AMBIENT_CAP : AMBIENT_PARTICLE_CAP)
      };
    }

    function allocParticle(mode, motion) {
      const { isProtected, start, end } = getParticleZoneBounds(mode, motion);
      if (end <= start) return null;
      let oldestAny = null;
      let oldestAnyLife = -1;
      let oldestDying = null;
      let oldestDyingRatio = -1;
      for (let i = start; i < end; i++) {
        const p = particlePool[i];
        if (!p.active) {
          p.active = true;
          activeParticleCount++;
          return p;
        }
        if (isProtected) {
          if (p.life > oldestAnyLife) {
            oldestAnyLife = p.life;
            oldestAny = p;
          }
        } else if (p.maxLife > 0 && p.life >= p.maxLife * 0.90) {
          const ratio = p.life / p.maxLife;
          if (ratio > oldestDyingRatio) {
            oldestDyingRatio = ratio;
            oldestDying = p;
          }
        }
      }
      if (isProtected) {
        return oldestAny;
      }
      return oldestDying;
    }

    function emitParticles(anchorEl, count, mode) {
      const motion = getMotionProfile();
      if (!motion.particles || !canvasCtx || !isDocVisible() || !isOverviewVisible()) return;
      const cap = Math.min(PARTICLE_POOL_CAP, motion.maxParticles);
      if (cap <= 0) return;
      const scaledCount = motion.tier === 'subtle'
        ? (mode === 'stream'
            ? Math.max(5, Math.ceil(count * 0.78))
            : mode === 'think'
              ? Math.max(2, Math.ceil(count * 0.65))
              : Math.max(8, Math.ceil(count * 0.85)))
        : count;
      const origin = getAnchorPoint(anchorEl);

      const colors = mode === 'crit'
        ? (palette.critColors || [palette.crimson, palette.gold])
        : mode === 'settle'
          ? (palette.settleColors || [palette.gold, palette.cyan])
          : mode === 'think'
            ? (palette.thinkColors || [palette.purple])
            : (palette.streamColors || [palette.cyan]);
      const modeCore = palette.coreByMode?.[mode] || palette.core || '#FFFFFF';

      for (let i = 0; i < scaledCount; i++) {
        const p = allocParticle(mode, motion);
        if (!p) break;
        p.mode = mode;
        p.phase = Math.random() * Math.PI * 2;
        if (mode === 'think') {
          const spreadX = (Math.random() - 0.5) * 52;
          p.kind = i % 4 === 0 ? 'star' : 'dust';
          p.x = origin.x - 18 + spreadX;
          p.y = origin.y + 8 + Math.random() * 12;
          p.vx = (Math.random() - 0.5) * 18;
          p.vy = -(36 + Math.random() * 44);
          p.gravity = -18;
          p.drag = 0.986;
          p.size = 1.2 + Math.random() * 0.8;
          p.life = 0;
          p.maxLife = 0.62 + Math.random() * 0.42;
          p.color = colors[i % colors.length];
          p.coreColor = modeCore;
          continue;
        }

        // Stream sparks fan gracefully upward & outward to the right while staying visible inside the card span.
        const angle = mode === 'stream'
          ? (-Math.PI * 0.76 + Math.random() * (Math.PI * 0.86))
          : (Math.random() * Math.PI * 2);
        const speed = mode === 'crit'
          ? (150 + Math.random() * 170)
          : mode === 'settle'
            ? (115 + Math.random() * 145)
            : (115 + Math.random() * 130);
        const isStar = (mode === 'crit' && i % 3 === 0) || (mode !== 'crit' && i % 4 === 0);
        p.kind = isStar ? 'star' : 'spark';
        p.x = origin.x + (Math.random() - 0.5) * (mode === 'stream' ? 14 : 26);
        p.y = origin.y + (Math.random() - 0.5) * (mode === 'stream' ? 10 : 14);
        p.vx = Math.cos(angle) * speed;
        p.vy = Math.sin(angle) * speed - (mode === 'stream' ? 28 : mode === 'crit' ? 54 : 40);
        p.gravity = mode === 'crit' ? 250 : mode === 'stream' ? 175 : 210;
        p.drag = 0.962;
        p.size = isStar
          ? (2.4 + Math.random() * 1.2)
          : mode === 'crit'
            ? (2.7 + Math.random() * 1.3)
            : mode === 'settle'
              ? (2.5 + Math.random() * 1.3)
              : (2.4 + Math.random() * 1.2);
        p.life = 0;
        p.maxLife = mode === 'crit'
          ? (0.78 + Math.random() * 0.34)
          : mode === 'settle'
            ? (0.72 + Math.random() * 0.32)
            : (0.62 + Math.random() * 0.30);
        p.color = colors[i % colors.length];
        p.coreColor = modeCore;
      }
      ensureRafRunning();
    }

    function clearFullTokCollapse() {
      if (fullTokCollapseTimer !== null) {
        clearTimeout(fullTokCollapseTimer);
        fullTokCollapseTimer = null;
      }
    }

    function shouldExpandRollingTokMain(nowMs = Date.now()) {
      return Boolean(
        roll.eligible
        && !roll.isPendingEmpty
        && !roll.isUnavailableEmpty
        && getMotionProfile().particles
        && getOptions().tokenUnit !== 'zh'
        && (roll.phase === 'streaming' || roll.activeStreamOutput > 0 || nowMs < roll.fullTokUntilMs)
      );
    }

    function formatRollingTokMain(val, nowMs = Date.now()) {
      const rounded = Math.round(Number(val) || 0);
      if (shouldExpandRollingTokMain(nowMs)) {
        return formatIntWithCommas(rounded);
      }
      return roll.fmtN(rounded);
    }

    function syncTokExpandedDom(el, isLong) {
      if (!el) return;
      if (el.dataset) {
        if (isLong) el.dataset.expanded = 'long';
        else delete el.dataset.expanded;
      } else if (isLong) {
        el.setAttribute?.('data-expanded', 'long');
      } else {
        el.removeAttribute?.('data-expanded');
      }
    }

    function scheduleFullTokCollapse(refNowMs = Date.now()) {
      if (disposed || roll.fullTokUntilMs <= 0) return;
      if (fullTokCollapseTimer !== null) return;
      const remainMs = Math.max(0, roll.fullTokUntilMs - refNowMs);
      fullTokCollapseTimer = unrefTimer(setTimeout(() => {
        fullTokCollapseTimer = null;
        if (disposed) return;
        const curNow = Date.now();
        if (roll.phase === 'streaming' || roll.activeStreamOutput > 0) {
          roll.fullTokUntilMs = Math.max(roll.fullTokUntilMs, curNow + 1600);
          scheduleFullTokCollapse(curNow);
          return;
        }
        if (curNow < roll.fullTokUntilMs) {
          scheduleFullTokCollapse(curNow);
          return;
        }
        roll.fullTokUntilMs = 0;
        flushRollDom(curNow);
      }, remainMs + 25));
    }

    function snapRollToTarget() {
      roll.curReq = roll.targetReq;
      roll.curTok = roll.targetTok;
      roll.curStreamTok = roll.targetStreamTok;
      roll.curCost = roll.targetCost;
      roll.turboUntilMs = 0;
      roll.turboRemainMs = 0;
      roll.fullTokUntilMs = 0;
      clearFullTokCollapse();
      roll.settleDeltaTok = 0;
      if (roll.liveStreamOutput <= 0) {
        roll.curStreamTok = 0;
        roll.targetStreamTok = 0;
      }
    }

    function isRollAnimating() {
      if (!roll.initialized || !roll.eligible || !getMotionProfile().particles || roll.isPendingEmpty || roll.isUnavailableEmpty) return false;
      if (Math.abs(roll.targetReq - roll.curReq) >= 0.05) return true;
      if (Math.abs(roll.targetTok - roll.curTok) >= 0.5) return true;
      if (Math.abs(roll.targetStreamTok - roll.curStreamTok) >= 0.5) return true;
      if (roll.hasCost && Math.abs(roll.targetCost - roll.curCost) >= 5e-6) return true;
      if (roll.turboRemainMs > 0 && roll.settleDeltaTok > 0) return true;
      return false;
    }

    function flushRollDom(nowMs = Date.now()) {
      if (roll.isPendingEmpty || roll.isUnavailableEmpty) return;

      if (domAnchors.reqMain) {
        const nextReqStr = roll.fmtN(Math.round(roll.curReq));
        if (nextReqStr !== roll.lastReqText || domAnchors.reqMain.textContent !== nextReqStr) {
          domAnchors.reqMain.textContent = nextReqStr;
          roll.lastReqText = nextReqStr;
        }
      }

      if (domAnchors.tokMain) {
        const expanded = shouldExpandRollingTokMain(nowMs);
        const nextTokStr = formatRollingTokMain(roll.curTok, nowMs);
        if (nextTokStr !== roll.lastTokText || domAnchors.tokMain.textContent !== nextTokStr) {
          domAnchors.tokMain.textContent = nextTokStr;
          roll.lastTokText = nextTokStr;
        }
        syncTokExpandedDom(domAnchors.tokMain, expanded && nextTokStr.length >= 9);
      }

      if (domAnchors.tokDelta) {
        const shouldShowDelta = roll.targetStreamTok > 0 || roll.curStreamTok >= 0.5;
        if (shouldShowDelta) {
          const val = Math.max(1, Math.round(roll.curStreamTok));
          const nextDeltaStr = formatShortDeltaNum(val);
          if (nextDeltaStr !== roll.lastTokDeltaText || domAnchors.tokDelta.textContent !== nextDeltaStr) {
            domAnchors.tokDelta.textContent = nextDeltaStr;
            roll.lastTokDeltaText = nextDeltaStr;
          }
          if (!roll.lastTokDeltaVisible || domAnchors.tokDelta.style?.display === 'none') {
            if (domAnchors.tokDelta.style) domAnchors.tokDelta.style.display = '';
            roll.lastTokDeltaVisible = true;
          }
        } else if (roll.lastTokDeltaVisible || domAnchors.tokDelta.style?.display !== 'none') {
          if (domAnchors.tokDelta.style) domAnchors.tokDelta.style.display = 'none';
          roll.lastTokDeltaVisible = false;
          roll.lastTokDeltaText = '';
        }
      }

      if (roll.hasCost) {
        if (roll.showMicro) {
          const parts = splitMoneyWithMicro(roll.curCost);
          if (domAnchors.costMain && (parts.mainStr !== roll.lastCostMainText || domAnchors.costMain.textContent !== parts.mainStr)) {
            domAnchors.costMain.textContent = parts.mainStr;
            roll.lastCostMainText = parts.mainStr;
          }
          if (domAnchors.costMicro && (parts.microStr !== roll.lastCostMicroText || domAnchors.costMicro.textContent !== parts.microStr)) {
            domAnchors.costMicro.textContent = parts.microStr;
            roll.lastCostMicroText = parts.microStr;
          }
        } else if (domAnchors.costMain) {
          const nextCostStr = roll.fmtMoney(roll.curCost);
          if (nextCostStr !== roll.lastCostMainText || domAnchors.costMain.textContent !== nextCostStr) {
            domAnchors.costMain.textContent = nextCostStr;
            roll.lastCostMainText = nextCostStr;
          }
        }
      }
    }

    function stepRollAndFlushDom(dt, nowWallMs) {
      if (!roll.initialized || !roll.eligible || roll.isPendingEmpty || roll.isUnavailableEmpty) return false;
      if (roll.turboRemainMs > 0) {
        roll.turboRemainMs = Math.max(0, roll.turboRemainMs - dt * 1000);
        if (nowWallMs >= roll.turboUntilMs) {
          roll.turboRemainMs = 0;
        }
      }
      const inTurbo = roll.turboRemainMs > 0;
      const tokRollingBeforeStep = Math.abs(roll.targetTok - roll.curTok) >= 0.5;
      if (
        getMotionProfile().particles
        && getOptions().tokenUnit !== 'zh'
        && (roll.phase === 'streaming' || roll.activeStreamOutput > 0 || tokRollingBeforeStep || inTurbo)
      ) {
        roll.fullTokUntilMs = Math.max(roll.fullTokUntilMs, nowWallMs + 1600);
        scheduleFullTokCollapse(nowWallMs);
      }

      const rateExp = inTurbo ? 6.5 : 12;
      const k = 1 - Math.exp(-dt * rateExp);

      const stepScalar = (cur, target, eps) => {
        const diff = target - cur;
        if (Math.abs(diff) < eps) return target;
        const next = cur + diff * k;
        return Math.abs(target - next) < eps ? target : next;
      };

      roll.curReq = stepScalar(roll.curReq, roll.targetReq, 0.05);
      roll.curTok = stepScalar(roll.curTok, roll.targetTok, 0.5);
      roll.curStreamTok = stepScalar(roll.curStreamTok, roll.targetStreamTok, 0.5);
      if (roll.hasCost) {
        roll.curCost = stepScalar(roll.curCost, roll.targetCost, 5e-6);
      }

      const hasDiff = Math.abs(roll.targetReq - roll.curReq) >= 0.05
        || Math.abs(roll.targetTok - roll.curTok) >= 0.5
        || Math.abs(roll.targetStreamTok - roll.curStreamTok) >= 0.5
        || (roll.hasCost && Math.abs(roll.targetCost - roll.curCost) >= 5e-6);

      if (!hasDiff && !inTurbo && roll.settleDeltaTok > 0) {
        roll.settleDeltaTok = 0;
        roll.targetStreamTok = roll.liveStreamOutput;
        roll.curStreamTok = roll.liveStreamOutput;
      }

      flushRollDom(nowWallMs);
      return hasDiff || (inTurbo && roll.settleDeltaTok > 0);
    }

    function syncRollTargets({
      ctxKey,
      eligible,
      canSmoothRoll,
      isPendingEmpty,
      isUnavailableEmpty,
      reqCount,
      totalTokens,
      streamOutput,
      activeStreamOutput,
      totalCost,
      showMicro,
      phase,
      fmtN,
      fmtMoney,
      nowMs
    }) {
      const nextReq = Number(reqCount) || 0;
      const nextTok = Number(totalTokens) || 0;
      const nextLiveStream = Math.max(0, Number(streamOutput) || 0);
      const nextActiveStream = Math.max(0, Number(activeStreamOutput) || 0);
      const hasCost = typeof totalCost === 'number' && Number.isFinite(totalCost);
      const nextCost = hasCost ? totalCost : 0;
      const isEligible = Boolean(eligible && !isUnavailableEmpty);

      const ctxChanged = !roll.initialized || ctxKey !== roll.lastCtxKey;
      const leftPending = roll.isPendingEmpty && !isPendingEmpty;
      const snapAll = ctxChanged || leftPending || !isEligible || !canSmoothRoll || isPendingEmpty || isUnavailableEmpty;

      roll.fmtN = fmtN;
      roll.fmtMoney = fmtMoney;
      roll.showMicro = Boolean(showMicro);
      roll.hasCost = hasCost;
      roll.eligible = isEligible;
      roll.isPendingEmpty = Boolean(isPendingEmpty);
      roll.isUnavailableEmpty = Boolean(isUnavailableEmpty);
      roll.liveStreamOutput = nextLiveStream;
      roll.activeStreamOutput = nextActiveStream;
      roll.phase = phase || 'idle';
      roll.lastCtxKey = ctxKey;
      roll.initialized = true;

      if (snapAll) {
        roll.settleDeltaTok = 0;
        roll.turboUntilMs = 0;
        roll.turboRemainMs = 0;
        if (canSmoothRoll && getOptions().tokenUnit !== 'zh' && (roll.phase === 'streaming' || nextActiveStream > 0)) {
          roll.fullTokUntilMs = Math.max(roll.fullTokUntilMs, nowMs + 1600);
          scheduleFullTokCollapse(nowMs);
        } else {
          roll.fullTokUntilMs = 0;
          clearFullTokCollapse();
        }
        roll.targetReq = nextReq;
        roll.curReq = nextReq;
        roll.targetTok = nextTok;
        roll.curTok = nextTok;
        roll.targetStreamTok = nextLiveStream;
        roll.curStreamTok = nextLiveStream;
        roll.targetCost = nextCost;
        roll.curCost = nextCost;
        return;
      }

      if (roll.turboRemainMs > 0 && nowMs >= roll.turboUntilMs) {
        roll.turboRemainMs = 0;
      }
      const inSettleCatchup = roll.settleDeltaTok > 0 && (
        roll.turboRemainMs > 0
        || Math.abs(nextTok - roll.curTok) >= 0.5
        || Math.abs((nextLiveStream + roll.settleDeltaTok) - roll.curStreamTok) >= 0.5
      );
      if (!inSettleCatchup) {
        roll.settleDeltaTok = 0;
      }
      const nextStreamTarget = nextLiveStream + (inSettleCatchup ? roll.settleDeltaTok : 0);

      roll.targetReq = nextReq;
      roll.targetTok = nextTok;
      roll.targetStreamTok = nextStreamTarget;
      roll.targetCost = nextCost;

      // Never fake-roll downwards: snap immediately when any target decreases.
      if (nextReq < roll.curReq) roll.curReq = nextReq;
      if (nextTok < roll.curTok) roll.curTok = nextTok;
      if (nextStreamTarget < roll.curStreamTok) roll.curStreamTok = nextStreamTarget;
      if (nextCost < roll.curCost) roll.curCost = nextCost;

      if (
        canSmoothRoll
        && getOptions().tokenUnit !== 'zh'
        && (roll.phase === 'streaming' || nextActiveStream > 0 || Math.abs(nextTok - roll.curTok) >= 0.5 || roll.turboRemainMs > 0)
      ) {
        roll.fullTokUntilMs = Math.max(roll.fullTokUntilMs, nowMs + 1600);
        scheduleFullTokCollapse(nowMs);
      } else if (roll.fullTokUntilMs > nowMs) {
        scheduleFullTokCollapse(nowMs);
      }
    }

    function clearParticlesAndStopRaf() {
      for (let i = 0; i < PARTICLE_POOL_CAP; i++) {
        particlePool[i].active = false;
      }
      activeParticleCount = 0;
      clearFloatBadges();
      if (canvasCtx && canvasWidth > 0 && canvasHeight > 0) {
        try { canvasCtx.clearRect(0, 0, canvasWidth, canvasHeight); } catch {}
      }
      if (rafId && typeof win?.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(rafId); } catch {}
      }
      rafId = 0;
      lastRafMs = 0;
      lastDrawMs = 0;
      streamSparkAccumMs = 0;
      streamPulseAccumMs = 0;
      thinkSparkAccumMs = 0;
      thinkClockAccumMs = 0;
      lastThinkClockText = '';
      bgSparkAccumMs = 0;
      lastObservedRafPhase = 'idle';
    }

    function getLivePhaseInfo(nowMs = Date.now()) {
      const bgCount = (isActive() && getOptions().liveBurnBackgroundSync !== false && !isSsh())
        ? state.activeBgCount
        : 0;
      if (!isActive() || !isRollingMode()) {
        return {
          phase: 'idle',
          activeStreaming: false,
          activeThinking: false,
          activeCount: 0,
          bgCount,
          thinkingSinceMs: 0,
          tokPerSec: 0,
          streamOutput: 0,
          streamCost: 0
        };
      }
      let streamingCount = 0;
      let thinkingCount = 0;
      let thinkingSinceMs = 0;
      for (const rec of state.activePhasesByCid.values()) {
        if (rec.lastOutputAtMs > 0 && (nowMs - rec.lastOutputAtMs) < STREAM_IDLE_TO_THINK_MS) {
          streamingCount++;
        } else {
          thinkingCount++;
          const startedAt = Number.isFinite(rec.startedAtMs) && rec.startedAtMs > 0 ? rec.startedAtMs : nowMs;
          if (!thinkingSinceMs || startedAt < thinkingSinceMs) {
            thinkingSinceMs = startedAt;
          }
        }
      }
      let tokPerSec = 0;
      let streamOutput = 0;
      let streamCost = 0;
      for (const slot of state.streamsByCid.values()) {
        if (slot.frozenUntilReconciled && nowMs >= slot.expiresAtMs) continue;
        streamOutput += (slot.estOutputTokens || 0) + (slot.carriedOutputTokens || 0);
        streamCost += (slot.estCostUsd || 0) + (slot.carriedCostUsd || 0);
        if (!slot.frozenUntilReconciled && (nowMs - slot.lastTickAtMs) < STREAM_IDLE_TO_THINK_MS) {
          tokPerSec += slot.tokPerSec || 0;
        }
      }
      const activeCount = state.activePhasesByCid.size;
      const phase = streamingCount > 0 ? 'streaming' : (thinkingCount > 0 ? 'thinking' : 'idle');
      return {
        phase,
        activeStreaming: phase === 'streaming',
        activeThinking: phase === 'thinking',
        activeCount,
        bgCount,
        thinkingSinceMs,
        tokPerSec,
        streamOutput,
        streamCost
      };
    }

    function hasActiveLiveEnergy(nowMs = Date.now()) {
      if (roll.initialized && !roll.eligible) return false;
      const info = getLivePhaseInfo(nowMs);
      return info.phase !== 'idle' || info.bgCount > 0;
    }

    function drawFourPointStar(ctx, r) {
      const outer = r * 1.7;
      const inner = r * 0.26;
      ctx.beginPath();
      ctx.moveTo(0, -outer);
      ctx.lineTo(inner, -inner);
      ctx.lineTo(outer, 0);
      ctx.lineTo(inner, inner);
      ctx.lineTo(0, outer);
      ctx.lineTo(-inner, inner);
      ctx.lineTo(-outer, 0);
      ctx.lineTo(-inner, -inner);
      ctx.closePath();
      ctx.fill();
    }

    function drawTaperedCometWedge(ctx, x, y, theta, ux, uy, tailLen, halfW) {
      const tailX = x - ux * tailLen;
      const tailY = y - uy * tailLen;
      ctx.beginPath();
      ctx.arc(x, y, halfW, theta - Math.PI * 0.5, theta + Math.PI * 0.5);
      ctx.lineTo(tailX, tailY);
      ctx.closePath();
      ctx.fill();
    }

    function drawParticle(p) {
      const haloAlpha = Number.isFinite(palette.haloAlpha) ? palette.haloAlpha : 0.22;
      const starHaloAlpha = Number.isFinite(palette.starHaloAlpha) ? palette.starHaloAlpha : 0.22;
      const coreFill = p.coreColor || palette.coreByMode?.[p.mode] || palette.core || '#FFFFFF';

      const progress = p.maxLife > 0 ? Math.min(1, Math.max(0, p.life / p.maxLife)) : 0;
      const alpha = p.mode === 'think'
        ? Math.max(0, Math.sin(progress * Math.PI) * 0.92)
        : Math.max(0, 1 - progress * progress);
      if (alpha <= 0.005) return;

      canvasCtx.save();
      if (p.mode === 'think') {
        const r = Math.max(0.8, p.size * (0.9 + 0.12 * Math.sin(progress * Math.PI)));
        if (p.kind === 'star') {
          canvasCtx.translate(p.x, p.y);
          canvasCtx.rotate(progress * 2.4);
          canvasCtx.globalAlpha = alpha * starHaloAlpha;
          canvasCtx.fillStyle = p.color;
          drawFourPointStar(canvasCtx, r * 1.35);
          canvasCtx.globalAlpha = alpha * 0.92;
          canvasCtx.fillStyle = p.color;
          drawFourPointStar(canvasCtx, r);
          canvasCtx.globalAlpha = alpha * 0.85;
          canvasCtx.fillStyle = coreFill;
          drawFourPointStar(canvasCtx, r * 0.42);
        } else {
          // Soft breathing stardust dot (dual-layer soft glow + focused point)
          canvasCtx.globalAlpha = alpha * haloAlpha;
          canvasCtx.fillStyle = p.color;
          canvasCtx.beginPath();
          canvasCtx.arc(p.x, p.y, r * 1.65, 0, Math.PI * 2);
          canvasCtx.fill();
          canvasCtx.globalAlpha = alpha * 0.90;
          canvasCtx.fillStyle = p.color;
          canvasCtx.beginPath();
          canvasCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
          canvasCtx.fill();
          canvasCtx.globalAlpha = alpha * 0.82;
          canvasCtx.fillStyle = coreFill;
          canvasCtx.beginPath();
          canvasCtx.arc(p.x, p.y, Math.max(0.45, r * 0.52), 0, Math.PI * 2);
          canvasCtx.fill();
        }
        canvasCtx.restore();
        return;
      }

      if (p.kind === 'star') {
        const r = Math.max(0.9, p.size * (1 - progress * 0.28));
        canvasCtx.translate(p.x, p.y);
        canvasCtx.rotate(progress * 4.2);
        // Subtle outer glow halo
        canvasCtx.globalAlpha = alpha * starHaloAlpha;
        canvasCtx.fillStyle = p.color;
        drawFourPointStar(canvasCtx, r * 1.38);
        // Sharp slender four-point star body
        canvasCtx.globalAlpha = alpha * 0.95;
        canvasCtx.fillStyle = p.color;
        drawFourPointStar(canvasCtx, r);
        // High-contrast focal core
        canvasCtx.globalAlpha = alpha;
        canvasCtx.fillStyle = coreFill;
        drawFourPointStar(canvasCtx, r * 0.42);
      } else {
        // Tapered Comet Spark: rounded leading head tapering linearly to 0px tail
        const r = Math.max(0.85, p.size * 0.68 * (1 - progress * 0.20));
        const speed = Math.hypot(p.vx, p.vy);
        const ux = speed > 1e-3 ? (p.vx / speed) : 1;
        const uy = speed > 1e-3 ? (p.vy / speed) : 0;
        const theta = Math.atan2(uy, ux);
        const tailLen = Math.max(r * 2.8, Math.min(34, speed * 0.092) * (1 - progress * 0.18));

        // 1. Soft same-hue outer halo wedge (half-width r * 1.65, alpha * 0.22)
        canvasCtx.globalAlpha = alpha * haloAlpha;
        canvasCtx.fillStyle = p.color;
        drawTaperedCometWedge(canvasCtx, p.x, p.y, theta, ux, uy, tailLen * 1.08, r * 1.65);

        // 2. Crisp tapered optical wedge body (half-width r ~ 1.0..1.6px -> 0px tail)
        canvasCtx.globalAlpha = alpha * 0.94;
        canvasCtx.fillStyle = p.color;
        drawTaperedCometWedge(canvasCtx, p.x, p.y, theta, ux, uy, tailLen, r);

        // 3. Pinpoint bright head focal core (radius r * 0.65)
        canvasCtx.globalAlpha = alpha;
        canvasCtx.fillStyle = coreFill;
        canvasCtx.beginPath();
        canvasCtx.arc(p.x, p.y, Math.max(0.5, r * 0.65), 0, Math.PI * 2);
        canvasCtx.fill();
      }
      canvasCtx.restore();
    }

    function drawParticlesOnly(cap = PARTICLE_POOL_CAP) {
      if (!canvasCtx) return;
      canvasCtx.clearRect(0, 0, canvasWidth, canvasHeight);
      if (activeParticleCount <= 0) return;
      const limit = Math.min(PARTICLE_POOL_CAP, Math.max(0, Number(cap) || PARTICLE_POOL_CAP));
      for (let i = 0; i < limit; i++) {
        const p = particlePool[i];
        if (!p.active) continue;
        drawParticle(p);
      }
    }

    function stepAndDrawParticles(dt) {
      if (!canvasCtx) return;
      canvasCtx.clearRect(0, 0, canvasWidth, canvasHeight);
      if (activeParticleCount <= 0) return;

      let alive = 0;
      for (let i = 0; i < PARTICLE_POOL_CAP; i++) {
        const p = particlePool[i];
        if (!p.active) continue;

        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          continue;
        }
        alive++;
        p.vy += p.gravity * dt;
        p.vx *= Math.pow(p.drag, dt * 60);
        if (p.mode === 'think') {
          p.x += (p.vx + Math.sin(p.life * 8 + p.phase) * 14) * dt;
        } else {
          p.x += p.vx * dt;
        }
        p.y += p.vy * dt;
        drawParticle(p);
      }
      activeParticleCount = alive;
    }

    function rafLoop(now) {
      rafId = 0;
      if (disposed || !isOverviewVisible() || !isDocVisible()) {
        clearParticlesAndStopRaf();
        return;
      }
      if (roll.initialized && !roll.eligible) {
        clearParticlesAndStopRaf();
        return;
      }
      const motion = getMotionProfile();
      if (!motion.particles) {
        snapRollToTarget();
        flushRollDom();
        clearParticlesAndStopRaf();
        return;
      }

      const minFrameGap = motion.fpsLimit > 0 ? (1000 / motion.fpsLimit) : 16.6;
      if (lastDrawMs && (now - lastDrawMs) < (minFrameGap - 1)) {
        rafId = win.requestAnimationFrame(rafLoop);
        return;
      }

      inRafLoop = true;
      let rollingNow = false;
      let phaseInfo = null;
      try {
        const dt = lastRafMs ? Math.min(0.1, Math.max(0.001, (now - lastRafMs) / 1000)) : 0.016;
        lastRafMs = now;
        lastDrawMs = now;
        const nowWallMs = Date.now();

        // 1. 60fps direct-DOM rolling interpolation (0 React re-renders).
        rollingNow = stepRollAndFlushDom(dt, nowWallMs);

        // 2. Active phase particle emitters & stopwatch.
        phaseInfo = getLivePhaseInfo(nowWallMs);
        if (phaseInfo.phase === 'streaming' && lastObservedRafPhase !== 'streaming') {
          streamSparkAccumMs = 9999;
        }
        if (lastObservedRafPhase === 'streaming' && phaseInfo.phase === 'thinking') {
          let phaseUpdated = false;
          for (const rec of state.activePhasesByCid.values()) {
            if (rec.phase !== 'thinking' && (rec.lastOutputAtMs <= 0 || (nowWallMs - rec.lastOutputAtMs) >= STREAM_IDLE_TO_THINK_MS)) {
              rec.phase = 'thinking';
              phaseUpdated = true;
            }
          }
          if (phaseUpdated) notifyImmediate();
        }
        lastObservedRafPhase = phaseInfo.phase;

        if (canvasCtx) {
          const dtMs = dt * 1000;
          if (phaseInfo.phase === 'streaming') {
            thinkSparkAccumMs = 0;
            thinkClockAccumMs = 0;
            lastThinkClockText = '';
            bgSparkAccumMs = 0;
            const rate = phaseInfo.tokPerSec;
            const sparkEveryMs = motion.tier === 'subtle'
              ? Math.max(360, 500 - rate * 0.70)
              : Math.max(320, 460 - rate * 0.75);
            streamSparkAccumMs += dtMs;
            if (streamSparkAccumMs >= sparkEveryMs) {
              streamSparkAccumMs = 0;
              const burst = rate >= 90 ? 11 : rate >= 45 ? 9 : rate >= 15 ? 8 : 7;
              emitParticles(domAnchors.valTok, burst, 'stream');
              emitParticles(domAnchors.valCost, burst, 'stream');
            }

            streamPulseAccumMs += dtMs;
            if (streamPulseAccumMs >= 860) {
              streamPulseAccumMs = 0;
              if (nowWallMs >= settleFxGuardUntilMs && motion.pop) {
                domAnchors.valTok?.classList?.remove('agy-lb-pop', 'agy-lb-crit');
                domAnchors.valCost?.classList?.remove('agy-lb-pop', 'agy-lb-crit');
                triggerClassAnim(domAnchors.valTok, 'agy-lb-pulse');
                triggerClassAnim(domAnchors.valCost, 'agy-lb-pulse');
              }
            }
          } else if (phaseInfo.phase === 'thinking') {
            streamSparkAccumMs = 0;
            streamPulseAccumMs = 0;
            bgSparkAccumMs = 0;

            // Real-time thinking charge stopwatch via direct DOM write (0 React re-renders).
            thinkClockAccumMs += dtMs;
            if (domAnchors.thinkClock && (thinkClockAccumMs >= 100 || !lastThinkClockText)) {
              thinkClockAccumMs = 0;
              const sinceMs = phaseInfo.thinkingSinceMs > 0 ? phaseInfo.thinkingSinceMs : nowWallMs;
              const elapsedSec = Math.max(0, (nowWallMs - sinceMs) / 1000);
              const nextClockText = `${thinkLabelBase} ${elapsedSec.toFixed(1)}s`;
              if (nextClockText !== lastThinkClockText || domAnchors.thinkClock.textContent !== nextClockText) {
                domAnchors.thinkClock.textContent = nextClockText;
                lastThinkClockText = nextClockText;
              }
            }

            // Ambient purple/indigo thinking stardust particles (strictly confined to ambient pool zone).
            const thinkEveryMs = motion.tier === 'subtle' ? 165 : 95;
            thinkSparkAccumMs += dtMs;
            if (thinkSparkAccumMs >= thinkEveryMs) {
              thinkSparkAccumMs = 0;
              thinkAnchorToggle = (thinkAnchorToggle + 1) % 2;
              emitParticles(domAnchors.valTok, 3, 'think');
              emitParticles(domAnchors.valCost, 3, 'think');
              if (thinkAnchorToggle === 0) {
                emitParticles(domAnchors.valReq, 2, 'think');
              }
            }
          } else if (phaseInfo.bgCount > 0) {
            streamSparkAccumMs = 0;
            streamPulseAccumMs = 0;
            thinkSparkAccumMs = 0;
            thinkClockAccumMs = 0;
            lastThinkClockText = '';
            const bgEveryMs = motion.tier === 'subtle' ? 340 : 220;
            bgSparkAccumMs += dtMs;
            if (bgSparkAccumMs >= bgEveryMs) {
              bgSparkAccumMs = 0;
              thinkAnchorToggle = (thinkAnchorToggle + 1) % 2;
              emitParticles(thinkAnchorToggle === 0 ? domAnchors.valReq : domAnchors.valTok, 2, 'think');
            }
          } else {
            streamSparkAccumMs = 0;
            streamPulseAccumMs = 0;
            thinkSparkAccumMs = 0;
            thinkClockAccumMs = 0;
            lastThinkClockText = '';
            bgSparkAccumMs = 0;
          }

          stepAndDrawParticles(dt);
        }
      } finally {
        inRafLoop = false;
      }

      // Idle 0% CPU guarantee: stop scheduling rAF immediately when particles, rolling and active phases are all idle.
      const hasEnergy = Boolean(canvasCtx) && Boolean(phaseInfo) && (phaseInfo.phase !== 'idle' || phaseInfo.bgCount > 0);
      if (activeParticleCount > 0 || rollingNow || hasEnergy) {
        if (!rafId) rafId = win.requestAnimationFrame(rafLoop);
      } else {
        lastRafMs = 0;
        lastDrawMs = 0;
      }
    }

    function ensureRafRunning() {
      if (disposed || rafId || inRafLoop || !isOverviewVisible() || !isDocVisible()) return;
      if (roll.initialized && !roll.eligible) return;
      if (typeof win?.requestAnimationFrame !== 'function') return;
      if (!getMotionProfile().particles) return;
      const hasCanvasWork = Boolean(canvasCtx) && (activeParticleCount > 0 || hasActiveLiveEnergy());
      if (!hasCanvasWork && !isRollAnimating()) return;
      lastRafMs = 0;
      rafId = win.requestAnimationFrame(rafLoop);
    }

    function triggerClassAnim(el, cls) {
      if (!el?.classList) return;
      el.classList.remove(cls);
      try { void el.offsetWidth; } catch {}
      el.classList.add(cls);
    }

    const cardFlashTimers = new WeakMap();
    function triggerCardFlash(cardEl, tone) {
      if (!cardEl?.classList) return;
      const prevTimer = cardFlashTimers.get(cardEl);
      if (prevTimer) {
        clearTimeout(prevTimer);
        transientTimers.delete(prevTimer);
        cardFlashTimers.delete(cardEl);
      }
      const color = tone === 'crimson' || tone === 'error'
        ? 'var(--agy-lb-crimson)'
        : tone === 'gold' || tone === 'warning'
          ? 'var(--agy-lb-gold)'
          : 'var(--agy-lb-cyan)';
      cardEl.style?.setProperty?.('--agy-lb-flash-color', color);
      triggerClassAnim(cardEl, 'agy-lb-card-flash');
      const clearFlash = () => {
        const t = cardFlashTimers.get(cardEl);
        if (t) {
          clearTimeout(t);
          transientTimers.delete(t);
          cardFlashTimers.delete(cardEl);
        }
        cardEl.classList?.remove('agy-lb-card-flash');
      };
      const timer = unrefTimer(setTimeout(clearFlash, 620));
      cardFlashTimers.set(cardEl, timer);
      transientTimers.add(timer);
      cardEl.addEventListener?.('animationend', ev => {
        if (!ev?.animationName || ev.animationName === 'agy-lb-card-flash-anim') clearFlash();
      }, { once: true });
    }

    function firePulseFx(pulse) {
      if (!pulse || disposed || !isOverviewVisible() || !isDocVisible()) return;
      if (roll.initialized && !roll.eligible) return;
      const motion = getMotionProfile();
      if (!motion.particles && !motion.pop) return;

      if (pulse.kind === 'cache-drop' || pulse.isCrit) {
        settleFxGuardUntilMs = Math.max(settleFxGuardUntilMs, Date.now() + 920);
        if (motion.particles) {
          emitParticles(domAnchors.valTok, 35, 'crit');
          emitParticles(domAnchors.valCost, 50, 'crit');
          if (pulse.deltaTokens > 0) {
            spawnFloatBadge(domAnchors.cardTok, formatShortDeltaNum(pulse.deltaTokens), 'crit', 'tok');
          }
          if (pulse.deltaCostUsd > 0) {
            spawnFloatBadge(domAnchors.cardCost, formatFloatCostDelta(pulse.deltaCostUsd), 'crit', 'cost');
          }
        }
        if (motion.pop) {
          domAnchors.valReq?.classList?.remove('agy-lb-pulse', 'agy-lb-pop');
          domAnchors.valTok?.classList?.remove('agy-lb-pulse', 'agy-lb-pop');
          domAnchors.valCost?.classList?.remove('agy-lb-pulse', 'agy-lb-pop');
          triggerClassAnim(domAnchors.valReq, 'agy-lb-crit');
          triggerClassAnim(domAnchors.valTok, 'agy-lb-crit');
          triggerClassAnim(domAnchors.valCost, 'agy-lb-crit');
        }
        if (motion.shake) {
          triggerClassAnim(domAnchors.cardReq, 'agy-lb-card-shake');
          triggerClassAnim(domAnchors.cardTok, 'agy-lb-card-shake');
          triggerClassAnim(domAnchors.cardCost, 'agy-lb-card-shake');
        } else if (motion.pop) {
          triggerCardFlash(domAnchors.cardReq, 'crimson');
          triggerCardFlash(domAnchors.cardTok, 'crimson');
          triggerCardFlash(domAnchors.cardCost, 'crimson');
        }
        return;
      }

      if (pulse.kind === 'settle' || pulse.kind === 'bg-settle') {
        settleFxGuardUntilMs = Math.max(settleFxGuardUntilMs, Date.now() + 780);
        const comboBoost = pulse.combo >= 5 ? 1.42 : pulse.combo >= 3 ? 1.22 : 1;
        if (motion.particles) {
          emitParticles(domAnchors.valReq, Math.round(16 * comboBoost), 'settle');
          emitParticles(domAnchors.valTok, Math.round(22 * comboBoost), 'settle');
          emitParticles(domAnchors.valCost, Math.round(30 * comboBoost), 'settle');
          if (pulse.deltaTokens > 0) {
            spawnFloatBadge(domAnchors.cardTok, formatShortDeltaNum(pulse.deltaTokens), 'settle', 'tok');
          }
          if (pulse.deltaCostUsd > 0) {
            spawnFloatBadge(domAnchors.cardCost, formatFloatCostDelta(pulse.deltaCostUsd), 'cost', 'cost');
          }
        }
        if (motion.pop) {
          triggerCardFlash(domAnchors.cardReq, 'cyan');
          triggerCardFlash(domAnchors.cardTok, 'cyan');
          triggerCardFlash(domAnchors.cardCost, 'gold');
          domAnchors.valReq?.classList?.remove('agy-lb-pulse', 'agy-lb-crit');
          domAnchors.valTok?.classList?.remove('agy-lb-pulse', 'agy-lb-crit');
          domAnchors.valCost?.classList?.remove('agy-lb-pulse', 'agy-lb-crit');
          triggerClassAnim(domAnchors.valReq, 'agy-lb-pop');
          triggerClassAnim(domAnchors.valTok, 'agy-lb-pop');
          triggerClassAnim(domAnchors.valCost, 'agy-lb-pop');
        }
      }
    }

    function clearDomAnchors() {
      domAnchors.valReq = null;
      domAnchors.valTok = null;
      domAnchors.valCost = null;
      domAnchors.reqMain = null;
      domAnchors.tokMain = null;
      domAnchors.tokDelta = null;
      domAnchors.costMain = null;
      domAnchors.costMicro = null;
      domAnchors.thinkClock = null;
      domAnchors.cardReq = null;
      domAnchors.cardTok = null;
      domAnchors.cardCost = null;
      roll.lastReqText = '';
      roll.lastTokText = '';
      roll.lastTokDeltaText = '';
      roll.lastTokDeltaVisible = false;
      roll.lastCostMainText = '';
      roll.lastCostMicroText = '';
      lastThinkClockText = '';
    }

    function detachCanvasStage() {
      snapRollToTarget();
      flushRollDom();
      clearParticlesAndStopRaf();
      if (resizeObserver) {
        try { resizeObserver.disconnect(); } catch {}
        resizeObserver = null;
      }
      if (resizeListenerBound) {
        win?.removeEventListener?.('resize', resizeCanvas);
        resizeListenerBound = false;
      }
      canvasEl = null;
      canvasCtx = null;
      stageEl = null;
      canvasWidth = 0;
      canvasHeight = 0;
      clearDomAnchors();
    }

    function attachCanvasStage(stageNode, canvasNode) {
      if (disposed) return;
      if (stageEl === stageNode && canvasEl === canvasNode) return;
      detachCanvasStage();
      stageEl = stageNode || null;
      canvasEl = canvasNode || null;
      if (!stageEl || !canvasEl) return;
      try {
        canvasCtx = canvasEl.getContext?.('2d') || null;
      } catch {
        canvasCtx = null;
      }
      syncThemePalette();
      resizeCanvas();

      if (typeof win?.ResizeObserver === 'function') {
        try {
          resizeObserver = new win.ResizeObserver(() => resizeCanvas());
          resizeObserver.observe(stageEl);
        } catch {
          resizeObserver = null;
        }
      } else if (typeof win?.addEventListener === 'function') {
        win.addEventListener('resize', resizeCanvas);
        resizeListenerBound = true;
      }
      ensureRafRunning();
    }

    // ---------- Visibility & Theme Listeners ----------

    const onVisibilityChange = () => {
      if (disposed) return;
      if (!isDocVisible()) {
        clearPendingFxQueue();
        clearParticlesAndStopRaf();
      } else {
        syncMountedProviders();
        maybeCatchUpBackgroundDelta();
        ensureRafRunning();
      }
      ensureProviderPollTimer();
    };

    const onThemeChange = () => {
      syncThemePalette();
    };

    doc?.addEventListener?.('visibilitychange', onVisibilityChange);
    win?.addEventListener?.('themechange', onThemeChange);
    if (typeof win?.MutationObserver === 'function' && doc?.documentElement) {
      try {
        themeObserver = new win.MutationObserver(() => syncThemePalette());
        themeObserver.observe(doc.documentElement, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-theme']
        });
      } catch {
        themeObserver = null;
      }
    }

    // ---------- Overlay Aggregation for Overview 3 Cards ----------

    function splitMoneyWithMicro(usdValue) {
      const opts = getOptions();
      const isCny = opts.currency === 'CNY';
      const rate = isCny ? getCnyRate() : 1;
      const sym = isCny ? '¥' : '$';
      const converted = Math.max(0, Number(usdValue) * rate);
      const fixed5 = converted.toFixed(5);
      const dot = fixed5.indexOf('.');
      return {
        mainStr: sym + fixed5.slice(0, dot + 3),
        microStr: fixed5.slice(dot + 3, dot + 6)
      };
    }

    function computeMergedView(api, nowMs) {
      const baseSummary = api.baseSummary || {};
      const baseRequests = Array.isArray(baseSummary.requests) ? baseSummary.requests : [];
      const baseIds = new Set();
      for (const r of baseRequests) {
        if (r && r.id) baseIds.add(String(r.id));
      }

      const eligible = isRangeLiveEligible(api.preset, api.range, nowMs);
      let deltaRequests = 0;
      let deltaSuccess = 0;
      let deltaErrors = 0;
      let deltaInput = 0;
      let deltaCacheRead = 0;
      let deltaOutput = 0;
      let deltaTokens = 0;
      let deltaCost = 0;
      let deltaPriced = 0;
      let deltaZeroCostErrs = 0;
      let deltaAnomalies = 0;

      if (eligible) {
        for (const r of state.settledById.values()) {
          if (!r || !r.id) continue;
          if (baseIds.has(r.id) || state.baseRequestIds.has(r.id)) continue;
          if (!matchAccountItem(r, api.activeEmail, api.accountEmails, api.hasAnyAttr)) continue;
          if (!matchesLiveRange(r, api, nowMs)) continue;

          deltaRequests += 1;
          if (r.status === 'success') deltaSuccess += 1;
          const isErr = r.status === 'error' || (typeof r.error === 'string' && r.error.trim() !== '');
          if (r.status === 'error') deltaErrors += 1;

          const inTok = Number(r.inputTokens) || 0;
          const cacheTok = Number(r.cacheReadTokens) || 0;
          const outTok = Number(r.outputTokens) || 0;
          const tokCount = inTok + cacheTok + outTok;

          deltaInput += inTok;
          deltaCacheRead += cacheTok;
          deltaOutput += outTok;
          deltaTokens += tokCount;

          const hasValidCost = typeof r.costUsd === 'number' && Number.isFinite(r.costUsd);
          const zeroTokenErr = isErr && tokCount <= 0;
          const reqCost = !zeroTokenErr && hasValidCost ? r.costUsd : null;
          if (reqCost != null) {
            deltaCost += reqCost;
            deltaPriced += 1;
          } else if (zeroTokenErr && hasValidCost) {
            deltaZeroCostErrs += 1;
          }
          if (r._isCacheDrop) deltaAnomalies += 1;
        }
      }

      let streamOutput = 0;
      let activeStreamOutput = 0;
      let streamCost = 0;
      let activeStreaming = false;
      let activeThinking = false;
      let phase = 'idle';
      let activePhaseCount = 0;
      let totalTokPerSec = 0;
      const activeBgCount = (eligible && !api.isUnavailableEmpty && getOptions().liveBurnBackgroundSync !== false && !isSsh())
        ? state.activeBgCount
        : 0;

      if (eligible && isRollingMode() && !api.isUnavailableEmpty) {
        for (const [cid, slot] of [...state.streamsByCid.entries()]) {
          if (slot.frozenUntilReconciled && nowMs >= slot.expiresAtMs) {
            state.streamsByCid.delete(cid);
            continue;
          }
          const slotTok = (slot.estOutputTokens || 0) + (slot.carriedOutputTokens || 0);
          streamOutput += slotTok;
          if (!slot.frozenUntilReconciled) {
            activeStreamOutput += slotTok;
          }
          streamCost += (slot.estCostUsd || 0) + (slot.carriedCostUsd || 0);
          if (!slot.frozenUntilReconciled && (nowMs - slot.lastTickAtMs) < STREAM_IDLE_TO_THINK_MS) {
            totalTokPerSec += slot.tokPerSec || 0;
          }
        }

        let streamingCount = 0;
        let thinkingCount = 0;
        for (const rec of state.activePhasesByCid.values()) {
          if (rec.lastOutputAtMs > 0 && (nowMs - rec.lastOutputAtMs) < STREAM_IDLE_TO_THINK_MS) {
            streamingCount++;
          } else {
            thinkingCount++;
          }
        }
        activePhaseCount = state.activePhasesByCid.size;
        if (streamingCount > 0) {
          phase = 'streaming';
          activeStreaming = true;
        } else if (thinkingCount > 0) {
          phase = 'thinking';
          activeThinking = true;
        }
      }

      const reqCount = baseRequests.length + deltaRequests;
      const successCount = (baseSummary.success || 0) + deltaSuccess;
      const failedCount = (api.failedTurnCount || 0) + deltaErrors;
      const totalErrBadge = Math.max(failedCount, (api.totalEventErrBadge || 0) + deltaErrors);

      const inputTokens = (baseSummary.inputTokens || 0) + deltaInput;
      const cacheReadTokens = (baseSummary.cacheReadTokens || 0) + deltaCacheRead;
      const outputTokens = (baseSummary.outputTokens || 0) + deltaOutput + streamOutput;
      const totalIn = inputTokens + cacheReadTokens;
      const totalTokens = (baseSummary.tokens || 0) + deltaTokens + streamOutput;
      const cacheHitPercent = totalIn > 0
        ? Number(((cacheReadTokens / totalIn) * 100).toFixed(1))
        : (baseSummary.cacheHitPercent ?? null);

      const pricedCount = (baseSummary.priced || 0) + deltaPriced;
      const baseCostValid = typeof baseSummary.cost === 'number' && Number.isFinite(baseSummary.cost);
      let totalCost = null;
      if (pricedCount > 0 || streamCost > 0) {
        totalCost = (baseCostValid ? baseSummary.cost : 0) + deltaCost + streamCost;
      } else if (baseCostValid) {
        totalCost = baseSummary.cost;
      } else if (deltaZeroCostErrs > 0 || reqCount === 0) {
        totalCost = 0;
      }

      const avgCost = pricedCount > 0 && totalCost != null ? totalCost / pricedCount : null;
      const anomalyCount = (api.anomalyCount || 0) + deltaAnomalies;

      const basePoints = Array.isArray(baseSummary.points) && baseSummary.points.length
        ? baseSummary.points
        : Array.from({ length: 32 }, () => ({ tokens: 0, requests: 0, cost: 0 }));
      const reqPoints = basePoints.map(p => Number(p?.requests) || 0);
      const tokPoints = basePoints.map(p => Number(p?.tokens) || 0);
      const costPoints = basePoints.map(p => Number(p?.cost) || 0);

      if (eligible && reqPoints.length > 0) {
        const lastIdx = reqPoints.length - 1;
        reqPoints[lastIdx] += deltaRequests;
        tokPoints[lastIdx] += deltaTokens + streamOutput;
        costPoints[lastIdx] += deltaCost + streamCost;
      }

      return {
        reqCount,
        eligible: Boolean(eligible && !api.isUnavailableEmpty),
        successCount,
        failedCount,
        retryErrCount: api.retryErrCount || 0,
        totalErrBadge,
        totalIn,
        cacheReadTokens,
        outputTokens,
        totalTokens,
        streamOutput,
        activeStreamOutput,
        streamCost,
        cacheHitPercent,
        totalCost,
        avgCost,
        anomalyCount,
        reqPoints,
        tokPoints,
        costPoints,
        phase,
        activeStreaming,
        activeThinking,
        activePhaseCount,
        activeBgCount,
        tokPerSec: Math.round(totalTokPerSec),
        comboCount: getActiveComboCount(nowMs),
        isRecentCacheDrop: nowMs < state.cacheDropAlertUntilMs
      };
    }

    // ---------- Isolated Leaf Component (R.memo + useSyncExternalStore) ----------

    let cachedMemoComponent = null;
    let cachedReactRef = null;

    function getLeafComponent(R) {
      if (cachedMemoComponent && cachedReactRef === R) return cachedMemoComponent;
      cachedReactRef = R;

      const noopSubscribe = () => () => {};
      function LiveMetricsStripInner(api) {
        const {
          h, t = s => s, text = uiText, icon, n, money, Tip, Spark, cacheTone,
          isPendingEmpty, isUnavailableEmpty, loadingHint, weeklyUsd, triggerDrill, active = true
        } = api;
        const renderIcon = typeof icon === 'function' ? icon : () => null;
        const renderSpark = typeof Spark === 'function' ? Spark : () => null;
        const renderTip = typeof Tip === 'function' ? Tip : ({ children }) => children;
        const fmtN = typeof n === 'function' ? n : (v => (v == null ? '-' : String(v)));
        const fmtMoney = typeof money === 'function' ? money : (v => (v == null ? '-' : `$${Number(v).toFixed(2)}`));

        // Subscribe strictly to liveStore when active (never calls native-ui emit; avoids inactive sibling instances firing effects).
        if (typeof R.useSyncExternalStore === 'function') {
          R.useSyncExternalStore(active ? subscribeStore : noopSubscribe, getStoreRev, getStoreRev);
        } else if (typeof R.useState === 'function' && typeof R.useEffect === 'function') {
          const [, setRev] = R.useState(liveRev);
          R.useEffect(() => (active ? subscribeStore(() => setRev(liveRev)) : undefined), [active]);
        }

        const stageRef = R.useRef ? R.useRef(null) : { current: null };
        const canvasRef = R.useRef ? R.useRef(null) : { current: null };
        const valReqRef = R.useRef ? R.useRef(null) : { current: null };
        const valTokRef = R.useRef ? R.useRef(null) : { current: null };
        const valCostRef = R.useRef ? R.useRef(null) : { current: null };
        const reqMainRef = R.useRef ? R.useRef(null) : { current: null };
        const tokMainRef = R.useRef ? R.useRef(null) : { current: null };
        const tokDeltaRef = R.useRef ? R.useRef(null) : { current: null };
        const costMainRef = R.useRef ? R.useRef(null) : { current: null };
        const costMicroRef = R.useRef ? R.useRef(null) : { current: null };
        const thinkClockRef = R.useRef ? R.useRef(null) : { current: null };
        const cardReqRef = R.useRef ? R.useRef(null) : { current: null };
        const cardTokRef = R.useRef ? R.useRef(null) : { current: null };
        const cardCostRef = R.useRef ? R.useRef(null) : { current: null };
        const lastFxPulseRef = R.useRef ? R.useRef(0) : { current: 0 };

        const nowMs = Date.now();
        const opts = getOptions();
        const motion = getMotionProfile();
        const preLiveEligible = Boolean(isRangeLiveEligible(api.preset, api.range, nowMs) && !isUnavailableEmpty);
        const primaryActiveStage = getPrimaryActiveStage();
        const isKnownSecondary = Boolean(
          active
          && primaryActiveStage
          && (
            (stageRef.current && stageRef.current !== primaryActiveStage)
            || (!stageRef.current && typeof R.useState === 'function')
          )
        );
        const canControlSharedState = (active && !isKnownSecondary) || (!active && overviewVisibleCount === 0);
        const nextComboScopeKey = `acct:${String(api.activeEmail || '').trim().toLowerCase()}`;
        const scopeResetNeeded = !preLiveEligible || (lastComboScopeKey !== '' && nextComboScopeKey !== lastComboScopeKey);
        const nextViewFilterCtx = {
          preset: api.preset,
          range: api.range,
          activeEmail: api.activeEmail,
          accountEmails: api.accountEmails,
          hasAnyAttr: api.hasAnyAttr,
          accountFetchedAt: api.accountFetchedAt,
          accounts: api.accounts,
          eligible: preLiveEligible
        };
        const view = computeMergedView(api, nowMs);
        const effectiveComboCount = scopeResetNeeded ? 0 : view.comboCount;
        const isLiveEligibleView = Boolean(view.eligible && !isUnavailableEmpty);
        const showMicro = opts.liveBurnMicroDecimals !== false && !isPendingEmpty && !isUnavailableEmpty && typeof view.totalCost === 'number' && Number.isFinite(view.totalCost);
        const ctxKey = `${api.preset || ''}|${api.activeEmail || ''}|${opts.currency || ''}|${opts.tokenUnit || ''}|${api.range?.start ?? ''}|${isUnavailableEmpty ? 1 : 0}`;
        const canSmoothRoll = isLiveEligibleView && motion.particles && !isPendingEmpty && !isUnavailableEmpty && typeof win?.requestAnimationFrame === 'function' && active && !isKnownSecondary && isDocVisible();

        if (canControlSharedState) {
          syncRollTargets({
            ctxKey,
            eligible: isLiveEligibleView,
            canSmoothRoll,
            isPendingEmpty: Boolean(isPendingEmpty),
            isUnavailableEmpty: Boolean(isUnavailableEmpty),
            reqCount: view.reqCount,
            totalTokens: view.totalTokens,
            streamOutput: view.streamOutput,
            activeStreamOutput: view.activeStreamOutput,
            totalCost: view.totalCost,
            showMicro,
            phase: view.phase,
            fmtN,
            fmtMoney,
            nowMs
          });
        }

        const displayReq = canControlSharedState ? roll.curReq : view.reqCount;
        const displayTok = canControlSharedState ? roll.curTok : view.totalTokens;
        const displayStreamTok = canControlSharedState ? roll.curStreamTok : view.streamOutput;
        const displayCost = canControlSharedState ? (roll.hasCost ? roll.curCost : null) : view.totalCost;
        const showTokDelta = !isPendingEmpty && !isUnavailableEmpty && (canControlSharedState ? (roll.targetStreamTok > 0 || roll.curStreamTok >= 0.5) : view.streamOutput >= 0.5);
        const initialReqText = isPendingEmpty ? '…' : isUnavailableEmpty ? '-' : fmtN(Math.round(displayReq));
        const initialTokExpanded = !isPendingEmpty && !isUnavailableEmpty && shouldExpandRollingTokMain(nowMs);
        const initialTokText = isPendingEmpty ? '…' : isUnavailableEmpty ? '-' : formatRollingTokMain(displayTok, nowMs);
        const initialTokExpandedLong = initialTokExpanded && initialTokText.length >= 9;
        const initialTokDeltaText = showTokDelta ? formatShortDeltaNum(Math.max(1, Math.round(displayStreamTok))) : '';
        const initialCostParts = (!isPendingEmpty && !isUnavailableEmpty && displayCost != null && showMicro)
          ? splitMoneyWithMicro(displayCost)
          : null;
        const initialCostMainText = (!isPendingEmpty && !isUnavailableEmpty && displayCost != null)
          ? (initialCostParts ? initialCostParts.mainStr : fmtMoney(displayCost))
          : '';
        const initialCostMicroText = initialCostParts ? initialCostParts.microStr : '';
        const staticThinkLabel = text('思考中', 'Thinking');
        thinkLabelBase = text('思考', 'Think');

        if (typeof R.useEffect === 'function') {
          R.useEffect(() => {
            ensureStyle();
            if (!active) return undefined;
            const myStage = stageRef.current;
            if (myStage) activeStages.add(myStage);
            overviewVisibleCount++;
            lastMountedOverviewVisible = true;
            syncMountedProviders();
            if (getOptions().liveBurnBackgroundSync !== false && !isSsh()) {
              if (!storeUnsub) attachReduxStore();
              else refreshActiveBgCount();
            }
            ensureProviderPollTimer();
            maybeCatchUpBackgroundDelta();
            if (isPrimaryActiveStage(myStage)) {
              attachCanvasStage(myStage, canvasRef.current);
            }
            return () => {
              if (myStage) activeStages.delete(myStage);
              overviewVisibleCount = Math.max(0, overviewVisibleCount - 1);
              if (overviewVisibleCount === 0) {
                lastMountedOverviewVisible = false;
                clearPendingFxQueue();
                detachCanvasStage();
                ensureProviderPollTimer();
              } else if (myStage && stageEl === myStage) {
                detachCanvasStage();
                notifyImmediate();
              }
            };
          }, [active]);

          R.useEffect(() => {
            const myStage = stageRef.current;
            if (active && myStage) activeStages.add(myStage);
            const ownsCanvas = Boolean(active) && isPrimaryActiveStage(myStage);

            if (ownsCanvas || (!active && overviewVisibleCount === 0)) {
              if (!preLiveEligible || (lastComboScopeKey !== '' && nextComboScopeKey !== lastComboScopeKey)) {
                resetCombo();
              }
              lastComboScopeKey = nextComboScopeKey;
              lastViewFilterCtx = nextViewFilterCtx;
            }

            // Reconcile actual leaf DOM textContent against React Fiber memoized text (prevents stale DOM after direct rAF writes).
            if (ownsCanvas && !isPendingEmpty && !isUnavailableEmpty) {
              if (reqMainRef.current && reqMainRef.current.textContent !== initialReqText) {
                reqMainRef.current.textContent = initialReqText;
              }
              if (tokMainRef.current) {
                if (tokMainRef.current.textContent !== initialTokText) {
                  tokMainRef.current.textContent = initialTokText;
                }
                syncTokExpandedDom(tokMainRef.current, initialTokExpandedLong);
              }
              if (tokDeltaRef.current) {
                if (showTokDelta) {
                  if (tokDeltaRef.current.textContent !== initialTokDeltaText) {
                    tokDeltaRef.current.textContent = initialTokDeltaText;
                  }
                  if (tokDeltaRef.current.style) tokDeltaRef.current.style.display = '';
                } else if (tokDeltaRef.current.style) {
                  tokDeltaRef.current.style.display = 'none';
                }
              }
              if (displayCost != null) {
                if (costMainRef.current && costMainRef.current.textContent !== initialCostMainText) {
                  costMainRef.current.textContent = initialCostMainText;
                }
                if (showMicro && costMicroRef.current && costMicroRef.current.textContent !== initialCostMicroText) {
                  costMicroRef.current.textContent = initialCostMicroText;
                }
              }
            }

            if (ownsCanvas && motion.particles && !isUnavailableEmpty) {
              attachCanvasStage(myStage, canvasRef.current);
              domAnchors.valReq = valReqRef.current;
              domAnchors.valTok = valTokRef.current;
              domAnchors.valCost = valCostRef.current;
              domAnchors.reqMain = reqMainRef.current;
              domAnchors.tokMain = tokMainRef.current;
              domAnchors.tokDelta = tokDeltaRef.current;
              domAnchors.costMain = costMainRef.current;
              domAnchors.costMicro = costMicroRef.current;
              domAnchors.thinkClock = thinkClockRef.current;
              domAnchors.cardReq = cardReqRef.current;
              domAnchors.cardTok = cardTokRef.current;
              domAnchors.cardCost = cardCostRef.current;
              roll.lastReqText = initialReqText;
              roll.lastTokText = initialTokText;
              roll.lastTokDeltaText = initialTokDeltaText;
              roll.lastTokDeltaVisible = showTokDelta;
              if (displayCost != null) {
                roll.lastCostMainText = initialCostMainText;
                roll.lastCostMicroText = initialCostMicroText;
              }
              if (!isLiveEligibleView) {
                clearPendingFxQueue();
                clearParticlesAndStopRaf();
              } else if (view.phase !== 'idle' || view.activeBgCount > 0 || isRollAnimating()) {
                ensureRafRunning();
              }
            } else if (!active || !motion.particles || isUnavailableEmpty) {
              if (thinkClockRef.current && thinkClockRef.current.textContent !== staticThinkLabel) {
                thinkClockRef.current.textContent = staticThinkLabel;
              }
              const ownsStage = Boolean(myStage && stageEl === myStage);
              if (ownsStage || overviewVisibleCount === 0 || !motion.particles) {
                if (!active || !motion.particles) clearPendingFxQueue();
                detachCanvasStage();
              }
            }
          });

          R.useEffect(() => {
            if (!active) {
              if (overviewVisibleCount === 0) clearPendingFxQueue();
              return;
            }
            if (!isPrimaryActiveStage(stageRef.current)) return;
            if (!isLiveEligibleView) {
              clearPendingFxQueue();
              return;
            }
            const curMotion = getMotionProfile();
            if (!curMotion.particles && !curMotion.pop) {
              clearPendingFxQueue();
              return;
            }
            if (!state.pendingFxQueue.length) return;
            const batch = state.pendingFxQueue.splice(0, state.pendingFxQueue.length);
            const playable = [];
            for (const p of batch) {
              if (!p || p.seq <= lastFxPulseRef.current) continue;
              lastFxPulseRef.current = Math.max(lastFxPulseRef.current, p.seq);
              playable.push(p);
            }
            if (!playable.length) return;
            playable.forEach((p, idx) => {
              if (idx === 0) {
                firePulseFx(p);
              } else {
                const timer = unrefTimer(setTimeout(() => {
                  fxStaggerTimers.delete(timer);
                  transientTimers.delete(timer);
                  if (disposed || !isOverviewVisible() || !isDocVisible()) return;
                  if (roll.initialized && !roll.eligible) return;
                  const nextMotion = getMotionProfile();
                  if (!nextMotion.particles && !nextMotion.pop) return;
                  firePulseFx(p);
                }, idx * FX_QUEUE_STAGGER_MS));
                fxStaggerTimers.add(timer);
                transientTimers.add(timer);
              }
            });
          }, [active, isLiveEligibleView, motion.tier, fxQueueSeq]);
        } else {
          // Non-hook synchronous render fallback (e.g. lightweight unit test renderer).
          ensureStyle();
          if (active || overviewVisibleCount === 0) {
            if (!preLiveEligible || (lastComboScopeKey !== '' && nextComboScopeKey !== lastComboScopeKey)) {
              resetCombo();
            }
            lastComboScopeKey = nextComboScopeKey;
            lastViewFilterCtx = nextViewFilterCtx;
          }
          if (active && !lastMountedOverviewVisible) {
            overviewVisibleCount = Math.max(1, overviewVisibleCount);
            lastMountedOverviewVisible = true;
            if (getOptions().liveBurnBackgroundSync !== false && !isSsh() && !storeUnsub) {
              attachReduxStore();
            }
            maybeCatchUpBackgroundDelta();
          } else if (!active && lastMountedOverviewVisible) {
            overviewVisibleCount = 0;
            lastMountedOverviewVisible = false;
            clearPendingFxQueue();
            clearParticlesAndStopRaf();
          }
        }

        const isLivePhase = view.activeStreaming || view.activeThinking;
        let costValueNode;
        if (isPendingEmpty) {
          costValueNode = '…';
        } else if (isUnavailableEmpty) {
          costValueNode = '-';
        } else if (showMicro && displayCost != null) {
          const parts = splitMoneyWithMicro(displayCost);
          costValueNode = h(R.Fragment, null,
            h('span', {
              ref: costMainRef,
              'data-testid': 'agy-live-burn-cost-main'
            }, parts.mainStr),
            h('span', {
              ref: costMicroRef,
              className: 'agy-lb-micro',
              'data-live': isLivePhase ? 'true' : 'false',
              'data-phase': view.phase,
              'data-testid': 'agy-live-burn-micro-decimals'
            }, parts.microStr));
        } else {
          costValueNode = h('span', {
            ref: costMainRef,
            'data-testid': 'agy-live-burn-cost-main'
          }, fmtMoney(displayCost));
        }

        const comboTier = effectiveComboCount >= 5 ? 'crit' : effectiveComboCount >= 3 ? 'super' : 'normal';
        const showCombo = !isUnavailableEmpty && effectiveComboCount >= 2;
        const streamingAttr = view.activeStreaming ? 'true' : 'false';
        const phaseAttr = view.phase;
        const bgActiveAttr = view.activeBgCount > 0 ? 'true' : 'false';
        const themeToneAttr = isLightTheme() ? 'light' : 'dark';
        const cacheToneFn = typeof cacheTone === 'function'
          ? cacheTone
          : ((pct, anomaly) => (anomaly ? 'drop' : pct == null ? 'neutral' : pct >= 75 ? 'high' : pct > 0 && pct < 40 ? 'low' : 'neutral'));

        const reqDetail = isUnavailableEmpty
          ? loadingHint
          : h('span', { className: 'inline-flex items-center gap-3 flex-wrap' },
              h('span', { className: 'pt-status', 'data-state': 'success' },
                h('span', { className: 'pt-status-dot', 'aria-hidden': true }),
                `${view.successCount} ${t('成功')}`),
              view.totalErrBadge > 0
                ? h('button', {
                    type: 'button',
                    className: 'pt-drill-btn pt-status',
                    'data-state': 'error',
                    'data-testid': 'agy-overview-drill-errors',
                    onClick: () => triggerDrill?.('events', 'error'),
                    title: text('点击查看当前时间范围内的错误与重试详情', 'Click to inspect errors in this time range')
                  },
                    h('span', { className: 'pt-status-dot', 'aria-hidden': true }),
                    view.failedCount > 0
                      ? `${view.failedCount} ${t('错误')}${view.retryErrCount > 0 ? ` (+${view.retryErrCount} ${text('重试', 'retry')})` : ''} ▾`
                      : `0 ${t('错误')} (${view.retryErrCount} ${text('次重试', 'retries')}) ▾`)
                : h('span', { className: 'pt-status', 'data-state': 'error' },
                    h('span', { className: 'pt-status-dot', 'aria-hidden': true }),
                    `0 ${t('错误')}`));

        const tokDetail = isUnavailableEmpty
          ? loadingHint
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
              h('span', null, `${fmtN(view.totalIn)} ${t('输入')} / ${fmtN(view.outputTokens)} ${t('输出')}`),
              view.cacheHitPercent != null && h('span', {
                style: { display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
                title: text(`缓存读取 ${fmtN(view.cacheReadTokens)} / 总输入 ${fmtN(view.totalIn)}`, `Cache read ${fmtN(view.cacheReadTokens)} / Total input ${fmtN(view.totalIn)}`)
              },
                h('span', null,
                  text('缓存命中 ', 'Cache hit '),
                  h('span', {
                    className: 'pt-cache-hit',
                    'data-tone': cacheToneFn(view.cacheHitPercent, view.isRecentCacheDrop),
                    'data-testid': 'agy-overview-cache-hit'
                  }, `${view.cacheHitPercent.toFixed(1)}%`),
                  ` (${fmtN(view.cacheReadTokens)})`),
                view.anomalyCount > 0 && h('button', {
                  type: 'button',
                  className: 'pt-drill-btn',
                  'data-testid': 'agy-overview-drill-cache-drop',
                  style: { color: 'var(--warning)', fontWeight: 500 },
                  onClick: () => triggerDrill?.('events', 'cache-drop')
                }, text(`${view.anomalyCount} 笔掉缓存 ▾`, `${view.anomalyCount} drops ▾`))));

        const costDetail = isUnavailableEmpty
          ? loadingHint
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
              h('span', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                h('span', null, view.avgCost != null ? text(`单次均价 ${fmtMoney(view.avgCost)}`, `Avg ${fmtMoney(view.avgCost)} / req`) : ''),
                h('button', {
                  type: 'button',
                  className: 'pt-drill-btn',
                  'data-testid': 'agy-overview-drill-pricing',
                  style: { color: 'var(--primary)', fontWeight: 500 },
                  onClick: () => triggerDrill?.('models', 'pricing')
                }, text('单价标准 ▾', 'Pricing ▾'))),
              weeklyUsd && weeklyUsd.calibratedCount > 0 && h(renderTip, { label: weeklyUsd.tipText },
                h('span', {
                  className: 'tabular-nums',
                  'data-testid': 'agy-overview-kpi-weekly-usd',
                  style: { display: 'flex', flexDirection: 'column', gap: 2, cursor: 'help' }
                }, ...(weeklyUsd.calibratedPools || []).map(p => h('span', { key: p.shortName },
                  text(
                    `${p.shortName} 周剩 ${fmtMoney(p.remUsd)} / 满 ${fmtMoney(p.fullUsd)}${p.isPrior ? '（上轮参考）' : ''}`,
                    `${p.shortName} wk ${fmtMoney(p.remUsd)} / ${fmtMoney(p.fullUsd)}${p.isPrior ? ' (prior ref)' : ''}`
                  ))))));

        const fgShortCount = `+${Math.max(1, view.activePhaseCount)}`;
        const reqPhaseOnlyLabel = view.activeStreaming
          ? text(`${fgShortCount} 吐字`, `${fgShortCount} live`)
          : view.activeThinking
            ? text(`${fgShortCount} 思考`, `${fgShortCount} think`)
            : '';
        const bgShortLabel = text(`后台 ${view.activeBgCount}`, `BG ${view.activeBgCount}`);
        const showReqFg = !isUnavailableEmpty && isLivePhase;
        const showReqBg = !isUnavailableEmpty && view.activeBgCount > 0;
        const showTokRate = !isUnavailableEmpty && view.activeStreaming && view.tokPerSec > 0;
        const showTokThink = !isUnavailableEmpty && !showTokRate && view.activeThinking;
        const showCostCritBadge = !isUnavailableEmpty && view.isRecentCacheDrop;
        const showSparkDot = !isUnavailableEmpty && isLivePhase && motion.particles;

        return h('div', {
          ref: stageRef,
          className: 'pt-metrics agy-lb-metrics',
          'data-testid': 'agy-live-burn-metrics',
          'data-motion': motion.tier,
          'data-theme-tone': themeToneAttr
        },
          motion.particles && !isUnavailableEmpty && h('canvas', {
            ref: canvasRef,
            className: 'agy-lb-canvas',
            'aria-hidden': true,
            'data-testid': 'agy-live-burn-canvas'
          }),

          // Card 1: Requests
          h('div', {
            ref: cardReqRef,
            className: 'pt-card pt-metric agy-lb-card',
            'data-card': 'requests',
            'data-phase': phaseAttr,
            'data-streaming': streamingAttr,
            'data-bg-active': bgActiveAttr
          },
            h('div', { className: 'pt-row pt-muted' },
              h('span', null, t('请求次数')),
              h('span', { className: 'agy-lb-head-right' },
                showReqFg && showReqBg
                  ? h('span', {
                      className: 'agy-lb-phase-badge',
                      'data-phase': phaseAttr,
                      'data-testid': 'agy-live-burn-req-phase'
                    },
                      h('span', { className: 'agy-lb-pulse-dot', 'aria-hidden': true }),
                      fgShortCount,
                      h('span', { className: 'agy-lb-badge-sep', 'aria-hidden': true }, '|'),
                      h('span', { 'data-testid': 'agy-live-burn-bg-active' }, bgShortLabel))
                  : showReqFg
                    ? h('span', {
                        className: 'agy-lb-phase-badge',
                        'data-phase': phaseAttr,
                        'data-testid': 'agy-live-burn-req-phase'
                      },
                        h('span', { className: 'agy-lb-pulse-dot', 'aria-hidden': true }),
                        reqPhaseOnlyLabel)
                    : showReqBg
                      ? h('span', {
                          className: 'agy-lb-phase-badge agy-lb-bg-badge',
                          'data-testid': 'agy-live-burn-bg-active'
                        },
                          h('span', { className: 'agy-lb-pulse-dot', 'aria-hidden': true }),
                          bgShortLabel)
                      : renderIcon('swap_horiz', 18))),
            h('div', { ref: valReqRef, className: 'pt-value agy-lb-value-wrap' },
              isPendingEmpty || isUnavailableEmpty
                ? initialReqText
                : h(R.Fragment, null,
                    h('span', { ref: reqMainRef, 'data-testid': 'agy-live-burn-req-main' }, initialReqText),
                    showCombo && h('span', {
                      key: `combo-${effectiveComboCount}`,
                      className: 'agy-lb-combo',
                      'data-tier': comboTier,
                      'data-testid': 'agy-live-burn-combo'
                    }, `COMBO x${effectiveComboCount}`))),
            reqDetail && h('div', { className: 'pt-muted' }, reqDetail),
            h('div', { className: 'agy-lb-spark-wrap' },
              h(renderSpark, { values: view.reqPoints }),
              showSparkDot && h('span', {
                className: 'agy-lb-spark-dot',
                'data-phase': phaseAttr,
                'aria-hidden': true
              }))),

          // Card 2: Total Tokens
          h('div', {
            ref: cardTokRef,
            className: 'pt-card pt-metric agy-lb-card',
            'data-card': 'tokens',
            'data-phase': phaseAttr,
            'data-streaming': streamingAttr,
            'data-bg-active': bgActiveAttr
          },
            h('div', { className: 'pt-row pt-muted' },
              h('span', null, t('累计 Token')),
              h('span', { className: 'agy-lb-head-right' },
                showTokRate
                  ? h('span', {
                      className: 'agy-lb-rate',
                      'data-testid': 'agy-live-burn-rate'
                    }, `⚡ ${view.tokPerSec}/s`)
                  : showTokThink
                    ? h('span', {
                        className: 'agy-lb-phase-badge',
                        'data-phase': 'thinking',
                        'data-testid': 'agy-live-burn-phase-badge'
                      },
                        h('span', { className: 'agy-lb-pulse-dot', 'aria-hidden': true }),
                        h('span', {
                          ref: thinkClockRef,
                          'data-testid': 'agy-live-burn-think-clock'
                        }, staticThinkLabel))
                    : renderIcon('token', 18))),
            h('div', { ref: valTokRef, className: 'pt-value agy-lb-value-wrap' },
              isPendingEmpty || isUnavailableEmpty
                ? initialTokText
                : h(R.Fragment, null,
                    h('span', {
                      ref: tokMainRef,
                      className: 'agy-lb-tok-main',
                      'data-expanded': initialTokExpandedLong ? 'long' : undefined,
                      'data-testid': 'agy-live-burn-tok-main'
                    }, initialTokText),
                    showTokDelta && h('span', {
                      ref: tokDeltaRef,
                      className: 'agy-lb-tok-delta',
                      'data-phase': phaseAttr,
                      'data-testid': 'agy-live-burn-tok-delta'
                    }, initialTokDeltaText))),
            tokDetail && h('div', { className: 'pt-muted' }, tokDetail),
            h('div', { className: 'agy-lb-spark-wrap' },
              h(renderSpark, { values: view.tokPoints }),
              showSparkDot && h('span', {
                className: 'agy-lb-spark-dot',
                'data-phase': phaseAttr,
                'aria-hidden': true
              }))),

          // Card 3: Cost
          h('div', {
            ref: cardCostRef,
            className: 'pt-card pt-metric agy-lb-card',
            'data-card': 'cost',
            'data-phase': phaseAttr,
            'data-streaming': streamingAttr,
            'data-bg-active': bgActiveAttr
          },
            h('div', { className: 'pt-row pt-muted' },
              h('span', null, t('费用')),
              h('span', { className: 'agy-lb-head-right' },
                showCostCritBadge
                  ? h('span', {
                      className: 'agy-lb-phase-badge agy-lb-crit-badge',
                      'data-testid': 'agy-live-burn-crit-badge'
                    }, text('暴击', 'Crit'))
                  : renderIcon('payments', 18))),
            h('div', { ref: valCostRef, className: 'pt-value agy-lb-value-wrap' }, costValueNode),
            costDetail && h('div', { className: 'pt-muted' }, costDetail),
            h('div', { className: 'agy-lb-spark-wrap' },
              h(renderSpark, { values: view.costPoints }),
              showSparkDot && h('span', {
                className: 'agy-lb-spark-dot',
                'data-phase': phaseAttr,
                'aria-hidden': true
              })))
        );
      }

      cachedMemoComponent = typeof R?.memo === 'function' ? R.memo(LiveMetricsStripInner) : LiveMetricsStripInner;
      return cachedMemoComponent;
    }

    function renderOverviewMetrics(api) {
      if (disposed || !api || !api.h || !api.R) return null;
      if (!isActive()) return null;
      const Leaf = getLeafComponent(api.R);
      return api.h(Leaf, api);
    }

    // ---------- Settings Drawer Section (Fixed 4 Controls + Telemetry Soft-Dep Notice) ----------

    function renderSettingsSection(api) {
      if (disposed || !api || !api.h) return null;
      const { h, t = s => s, text = uiText, settingsSection, Select, UP, TP, hasTelemetry = true } = api;
      const opts = api.options || getOptions();
      const toggle = api.toggle || ((key, label, description) => h(UP, {
        key,
        label: t(label),
        description,
        'data-testid': `agy-setting-row-${key}`,
        rightElement: h('input', {
          type: 'checkbox',
          checked: opts[key] !== false,
          onChange: ev => { void changeFn({ [key]: Boolean(ev?.target?.checked) }); },
          'aria-label': t(label),
          'data-testid': `agy-setting-${key}`
        })
      }));

      const notice = !hasTelemetry
        ? h('div', {
            className: 'pt-acct-warn-box agy-lb-notice',
            role: 'status',
            'data-testid': 'agy-live-burn-telemetry-notice'
          }, h('span', null, text('需先启用「统计与额度」模块后在「概览」生效', 'Enable the "Telemetry & Quota" module first to activate Live Burn Meter in Overview')))
        : null;

      const motionNotice = prefersReducedMotion
        ? h('div', {
            className: 'pt-acct-warn-box agy-lb-notice',
            role: 'status',
            'data-testid': 'agy-live-burn-motion-notice',
            'data-reason': 'reduced'
          }, h('span', null, text('系统已开启「减少动态效果」，粒子、连击与 60fps 滚表动效已自动暂停（数值仍实时更新）。', 'System "Reduce motion" is enabled. Particles, COMBO, and 60fps rolling animations are paused (numbers still update live).')))
        : opts.memoryEcoCss === true
          ? h('div', {
              className: 'pt-acct-warn-box agy-lb-notice',
              role: 'status',
              'data-testid': 'agy-live-burn-motion-notice',
              'data-reason': 'eco'
            },
            h('span', null, text('已开启「省电样式」，粒子、连击与 60fps 滚表动效已自动暂停（数值仍实时更新）。', 'Eco mode is enabled. Particles, COMBO, and 60fps rolling animations are paused (numbers still update live).')),
            h('button', {
              type: 'button',
              className: 'pt-mod-cfg-link',
              'data-testid': 'agy-live-burn-disable-eco',
              onClick: () => { void changeFn({ memoryEcoCss: false }); }
            }, text('关闭省电样式', 'Turn off Eco mode')))
          : null;

      if (notice || motionNotice) ensureStyle();

      const rows = [
        toggle(
          'liveBurnEnabled',
          text('启用更牛逼的消耗量', 'Enable live burn meter'),
          text('在「概览」3 张核心卡片中以赛博暴击粒子动态呈现消耗变化，可随时暂停而无需卸载模块。', 'Animate the 3 Overview KPI cards with cyber crit particles; pause anytime without uninstalling.')
        ),
        h(UP, {
          key: 'liveBurnMode',
          label: text('同步模式', 'Sync mode'),
          description: text('实时滚表在吐字时保守估算并在结束时向上校准；精准落袋仅在每笔请求结束后跳动。', 'Rolling estimates conservatively while streaming and reconciles upward; Settled updates only on completion.'),
          'data-testid': 'agy-setting-row-liveBurnMode',
          rightElement: h(Select, {
            value: opts.liveBurnMode || 'rolling',
            onChange: liveBurnMode => { void changeFn({ liveBurnMode }); },
            label: text('同步模式', 'Sync mode'),
            testId: 'agy-live-burn-mode',
            items: [
              ['rolling', text('实时滚表（估算+结算校准）', 'Rolling live (estimate + reconcile)')],
              ['settled', text('精准落袋（每笔结束精准跳动）', 'Settled only (jump on completion)')]
            ]
          })
        }),
        toggle(
          'liveBurnMicroDecimals',
          text('费用微小数显示', 'Micro-decimal digits'),
          text('在费用主数 2 位小数后附高亮第 3-5 位尾数，流式小额消耗清晰可见（按当前币种换算）。', 'Show highlighted 3rd-5th decimal digits after the main cost figure in the active currency.')
        ),
        toggle(
          'liveBurnBackgroundSync',
          text('同步后台会话与子智能体', 'Sync background chats & subagents'),
          text('监听同主机后台步进并按单会话读库亚秒入账；SSH 远端窗口自动跳过交由全量轮询兜底。', 'Watch same-host background steps for sub-second updates; skipped on SSH windows.')
        )
      ];

      const body = h(api.R?.Fragment || 'div', null, notice, motionNotice, h(TP, null, ...rows));
      return typeof settingsSection === 'function'
        ? settingsSection(text('更牛逼的消耗量', 'Live Burn Meter'), body)
        : body;
    }

    // ---------- Lifecycle: syncOptions / getDebugState / dispose ----------

    function computeOptionsSig(motion = getMotionProfile()) {
      const opts = getOptions();
      return [
        isActive() ? 1 : 0,
        motion.tier,
        opts.liveBurnMode || 'rolling',
        opts.liveBurnMicroDecimals !== false ? 1 : 0,
        opts.liveBurnBackgroundSync !== false ? 1 : 0,
        opts.currency || 'USD',
        opts.tokenUnit || 'compact',
        opts.language || 'zh-CN',
        isSsh() ? 1 : 0
      ].join('|');
    }

    function clearBackgroundSyncPending() {
      if (reduxDebounceTimer !== null) {
        clearTimeout(reduxDebounceTimer);
        reduxDebounceTimer = null;
      }
      if (deltaBatchTimer !== null) {
        clearTimeout(deltaBatchTimer);
        deltaBatchTimer = null;
      }
      for (const timer of retryTimers.values()) clearTimeout(timer);
      retryTimers.clear();
      state.dirtyCids.clear();
      state.retryCounts.clear();
    }

    function syncOptions() {
      if (disposed) return;
      const motion = getMotionProfile();
      const nextSig = computeOptionsSig(motion);
      if (nextSig === lastOptionsSig) return;
      lastOptionsSig = nextSig;
      if (!motion.particles || !isActive()) {
        clearPendingFxQueue();
        detachCanvasStage();
      }
      if (!isActive()) {
        unsubscribeAllProviders();
        state.streamsByCid.clear();
        state.activePhasesByCid.clear();
        state.activeBgCount = 0;
        resetCombo();
        state.cacheDropAlertUntilMs = 0;
        if (providerPollTimer !== null) {
          clearInterval(providerPollTimer);
          providerPollTimer = null;
        }
        clearBackgroundSyncPending();
      } else {
        syncMountedProviders();
        if (getOptions().liveBurnBackgroundSync !== false && !isSsh()) {
          attachReduxStore();
          refreshActiveBgCount();
          maybeCatchUpBackgroundDelta();
        } else {
          state.activeBgCount = 0;
          clearBackgroundSyncPending();
        }
        ensureProviderPollTimer();
      }
      notifyImmediate();
    }

    function getDebugState() {
      const nowMs = Date.now();
      let protectedParticleCount = 0;
      let ambientParticleCount = 0;
      const ambientParticles = [];
      for (let i = 0; i < PARTICLE_POOL_CAP; i++) {
        const p = particlePool[i];
        if (i >= PROTECTED_PARTICLE_CAP) {
          ambientParticles.push({
            slot: i,
            active: p.active,
            kind: p.kind,
            mode: p.mode,
            x: p.x,
            y: p.y,
            vx: p.vx,
            vy: p.vy,
            size: p.size,
            color: p.color,
            life: p.life,
            maxLife: p.maxLife
          });
        }
        if (!p.active) continue;
        if (i < PROTECTED_PARTICLE_CAP) {
          protectedParticleCount++;
        } else {
          ambientParticleCount++;
        }
      }
      return {
        disposed,
        active: isActive(),
        rollingMode: isRollingMode(),
        overviewVisible: isOverviewVisible(),
        liveRev,
        listenerCount: liveListeners.size,
        baseRequestCount: state.baseRequestIds.size,
        seenHistoricalCount: state.seenHistoricalIds.size,
        baseUpdatedAtMs: state.baseUpdatedAtMs,
        pricingRateCount: state.pricingRates.length,
        settledCount: state.settledById.size,
        settledIds: [...state.settledById.keys()],
        streamCount: state.streamsByCid.size,
        streams: Object.fromEntries([...state.streamsByCid.entries()].map(([cid, s]) => [cid, {
          stepIndex: s.stepIndex,
          model: s.model,
          estOutputTokens: s.estOutputTokens,
          estCostUsd: s.estCostUsd,
          carriedOutputTokens: s.carriedOutputTokens,
          carriedCostUsd: s.carriedCostUsd,
          tokPerSec: s.tokPerSec,
          frozenUntilReconciled: s.frozenUntilReconciled,
          expiresAtMs: s.expiresAtMs
        }])),
        activePhases: Object.fromEntries([...state.activePhasesByCid.entries()].map(([cid, p]) => [cid, { ...p }])),
        activeBgCount: state.activeBgCount,
        lastModelByCid: Object.fromEntries(state.lastModelByCid.entries()),
        summaryBaselineCount: state.summaryBaseline.size,
        dirtyCids: [...state.dirtyCids],
        retryCounts: Object.fromEntries(state.retryCounts.entries()),
        dbStampsCount: state.dbStampsByCid.size,
        deltaInFlight: state.deltaInFlight,
        providerSubCount: providerUnsubs.size,
        hasStoreSub: Boolean(storeUnsub),
        hasStyleEl: Boolean(styleEl),
        hasResizeObserver: Boolean(resizeObserver),
        hasDomAnchors: Boolean(
          domAnchors.valReq || domAnchors.valTok || domAnchors.valCost
          || domAnchors.reqMain || domAnchors.tokMain || domAnchors.costMain
          || domAnchors.cardReq || domAnchors.cardTok || domAnchors.cardCost
        ),
        rafActive: Boolean(rafId),
        activeParticleCount,
        protectedParticleCount,
        ambientParticleCount,
        ambientParticles,
        canvasWidth,
        canvasHeight,
        activeFloatBadgeCount: activeFloatBadges.length,
        activeFloatBadgeTones: activeFloatBadges.map(b => b.tone),
        pendingFxQueueLength: state.pendingFxQueue.length,
        fxQueueSeq,
        settleFxGuardUntilMs,
        palette: { ...palette },
        thinkClockText: lastThinkClockText,
        roll: {
          initialized: roll.initialized,
          curReq: roll.curReq,
          targetReq: roll.targetReq,
          curTok: roll.curTok,
          targetTok: roll.targetTok,
          curStreamTok: roll.curStreamTok,
          targetStreamTok: roll.targetStreamTok,
          curCost: roll.curCost,
          targetCost: roll.targetCost,
          turboUntilMs: roll.turboUntilMs,
          turboRemainMs: roll.turboRemainMs,
          fullTokUntilMs: roll.fullTokUntilMs,
          settleDeltaTok: roll.settleDeltaTok,
          eligible: roll.eligible,
          lastCtxKey: roll.lastCtxKey
        },
        combo: { count: getActiveComboCount(nowMs), rawCount: state.combo.count, lastAtMs: state.combo.lastAtMs },
        lastPulse: state.lastPulse,
        motionProfile: getMotionProfile(),
        // Expose pure helpers for focused unit verification without touching globals.
        _helpers: {
          pricingKey,
          resolveRate,
          estimateCostClient,
          scanWeightedDelta,
          isStepInFlight,
          isProviderRunning,
          formatSummaryTimestamp,
          isCacheDropCrit,
          matchAccountItem,
          isRangeLiveEligible,
          matchesLiveRange,
          isHistoricalRequest,
          matchesActivePulseScope,
          splitMoneyWithMicro,
          formatShortDeltaNum,
          formatRollingTokMain,
          getAnchorPoint,
          spawnFloatBadge,
          emitParticles,
          computeMergedView: (api, overrideNowMs) => computeMergedView(api, Number.isFinite(overrideNowMs) ? overrideNowMs : Date.now())
        }
      };
    }

    function dispose() {
      if (disposed) return;
      disposed = true;

      unsubscribeAllProviders();
      if (typeof storeUnsub === 'function') {
        try { storeUnsub(); } catch {}
      }
      storeUnsub = null;
      lastSummariesRef = null;
      lastExtSummariesRef = null;

      if (reducedMotionMql) {
        try {
          if (typeof reducedMotionMql.removeEventListener === 'function') {
            reducedMotionMql.removeEventListener('change', onReducedMotionChange);
          } else if (typeof reducedMotionMql.removeListener === 'function') {
            reducedMotionMql.removeListener(onReducedMotionChange);
          }
        } catch {}
        reducedMotionMql = null;
      }

      doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      win?.removeEventListener?.('themechange', onThemeChange);
      if (themeObserver) {
        try { themeObserver.disconnect(); } catch {}
        themeObserver = null;
      }

      if (providerPollTimer !== null) { clearInterval(providerPollTimer); providerPollTimer = null; }
      if (frozenSweepTimer !== null) { clearTimeout(frozenSweepTimer); frozenSweepTimer = null; }
      if (comboExpireTimer !== null) { clearTimeout(comboExpireTimer); comboExpireTimer = null; }
      clearFullTokCollapse();
      if (streamNotifyTimer !== null) { clearTimeout(streamNotifyTimer); streamNotifyTimer = null; }
      if (reduxDebounceTimer !== null) { clearTimeout(reduxDebounceTimer); reduxDebounceTimer = null; }
      if (deltaBatchTimer !== null) { clearTimeout(deltaBatchTimer); deltaBatchTimer = null; }
      clearPendingFxQueue();
      for (const timer of retryTimers.values()) clearTimeout(timer);
      retryTimers.clear();
      for (const timer of transientTimers) clearTimeout(timer);
      transientTimers.clear();
      settleFxGuardUntilMs = 0;

      try {
        stageEl?.querySelectorAll?.('.agy-lb-float')?.forEach(el => el.remove?.());
      } catch {}
      detachCanvasStage();
      clearDomAnchors();

      if (styleEl) {
        try { styleEl.remove?.(); } catch {}
        styleEl = null;
      }

      state.baseRequestIds.clear();
      state.seenHistoricalIds.clear();
      state.baseUpdatedAtMs = 0;
      state.pricingRates = [];
      state.settledById.clear();
      state.streamsByCid.clear();
      state.activePhasesByCid.clear();
      state.activeBgCount = 0;
      state.lastModelByCid.clear();
      state.summaryBaseline.clear();
      state.dbStampsByCid.clear();
      state.dirtyCids.clear();
      state.retryCounts.clear();
      state.deltaInFlight = false;
      state.lastPulse = null;
      state.pendingFxQueue.length = 0;
      fxQueueSeq = 0;
      lastViewFilterCtx = null;
      lastComboScopeKey = '';
      resetCombo();
      state.cacheDropAlertUntilMs = 0;

      roll.initialized = false;
      roll.curReq = 0;
      roll.targetReq = 0;
      roll.curTok = 0;
      roll.targetTok = 0;
      roll.curStreamTok = 0;
      roll.targetStreamTok = 0;
      roll.curCost = 0;
      roll.targetCost = 0;
      roll.turboUntilMs = 0;
      roll.turboRemainMs = 0;
      roll.fullTokUntilMs = 0;
      roll.settleDeltaTok = 0;
      roll.liveStreamOutput = 0;
      roll.activeStreamOutput = 0;
      roll.eligible = true;
      roll.lastCtxKey = '';

      liveListeners.clear();
      activeStages.clear();
      overviewVisibleCount = 0;
      lastMountedOverviewVisible = false;
      lastOptionsSig = '';
      cachedMemoComponent = null;
      cachedReactRef = null;
    }

    // Bootstrap with initial dashboard snapshot if available.
    const initialDash = getDashboard();
    if (initialDash) ingestDashboard(initialDash);
    syncThemePalette();
    if (isActive()) {
      syncMountedProviders();
      ensureProviderPollTimer();
      attachReduxStore();
    }
    lastOptionsSig = computeOptionsSig();

    return {
      ingestDashboard,
      ingestState,
      syncOptions,
      renderOverviewMetrics,
      renderSettingsSection,
      getDebugState,
      dispose
    };
  };
})();
