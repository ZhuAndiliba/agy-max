(() => {
  const POLL_DETAILS_MS = 15_000;
  const POLL_INDICATOR_MS = 60_000;
  const DEFAULT_HEALTHY_CAP_MB = 5500;
  const BOOST_NOISE_MB = 30;
  const PILL_FEEDBACK_MS = 2_600;
  const LS_HEAVY_HINT_MB = 1_400;

  function toneInfo(snapshot, uiText) {
    const totalMb = Number(snapshot?.totalMb) || 0;
    const orphanCount = Array.isArray(snapshot?.orphans) ? snapshot.orphans.length : 0;
    const tone = snapshot?.tone || (totalMb >= 4000 || orphanCount >= 2 ? 'bloated' : (totalMb >= 2200 || orphanCount > 0 ? 'warm' : 'healthy'));
    if (tone === 'bloated') {
      return {
        tone: 'bloated',
        color: '#ef4444',
        bg: 'rgba(239, 68, 68, 0.15)',
        label: uiText('拥挤', 'High')
      };
    }
    if (tone === 'warm') {
      return {
        tone: 'warm',
        color: '#f59e0b',
        bg: 'rgba(245, 158, 11, 0.16)',
        label: uiText('偏高', 'Warm')
      };
    }
    return {
      tone: 'healthy',
      color: '#10b981',
      bg: 'rgba(16, 185, 129, 0.15)',
      label: uiText('健康', 'Healthy')
    };
  }

  function formatMemShort(mb, unit = 'gb') {
    const val = Math.max(0, Number(mb) || 0);
    if (unit === 'pct') {
      const pct = Math.min(99, Math.max(5, Math.round((val / DEFAULT_HEALTHY_CAP_MB) * 100)));
      return `${pct}%`;
    }
    if (val >= 1000) return `${(val / 1024).toFixed(1)}G`;
    return `${Math.round(val)}M`;
  }

  function formatMemDetail(mb) {
    const val = Math.max(0, Number(mb) || 0);
    if (val >= 1024) return `${(val / 1024).toFixed(2)} GB`;
    return `${Math.round(val)} MB`;
  }

  globalThis.__agyCreateMemoryGuard = function createMemoryGuard(env) {
    const doc = env.document || (typeof document !== 'undefined' ? document : null);
    const uiText = (zh, en) => (typeof env.uiText === 'function' ? env.uiText(zh, en) : zh);

    let disposed = false;
    let snapshot = null;
    let loadingPromise = null;
    let boosting = false;
    let restartingLs = false;
    let lastBoostResult = null;
    let lastError = '';
    let pollTimer = null;
    let pollInterval = 0;
    let visiblePanels = 0;
    let reconnectTimer = null;
    let feedbackTimer = null;
    let pillFeedback = '';
    let lastDockAccent = '';

    const setText = (el, val) => { if (el && el.textContent !== val) el.textContent = val; };
    const setDisplay = (el, val) => { if (el?.style && el.style.display !== val) el.style.display = val; };
    const isActiveTurnBusy = () => Boolean(
      typeof env.isTurnBusy === 'function' ? env.isTurnBusy() : env.isLanguageServerBusy?.() === true
    );

    function clearPillFeedback() {
      if (feedbackTimer !== null) {
        clearTimeout(feedbackTimer);
        feedbackTimer = null;
      }
      pillFeedback = '';
    }

    function showPillFeedback(msg) {
      clearPillFeedback();
      if (!msg || !dockPillBtn) return;
      pillFeedback = msg;
      feedbackTimer = setTimeout(() => {
        feedbackTimer = null;
        pillFeedback = '';
        if (!disposed) syncDom();
      }, PILL_FEEDBACK_MS);
    }

    let styleEl = null;
    let dockPillBtn = null;
    let dockDotEl = null;
    let dockLabelEl = null;
    let dockBadgeEl = null;
    doc?.addEventListener?.('visibilitychange', ensurePolling);

    function isActive() {
      const opts = env.options?.() || {};
      return !disposed && opts.enabled !== false && (typeof env.hasModule === 'function' ? env.hasModule('memory-guard') : true);
    }

    function notifyChange() {
      syncDom();
      if (visiblePanels > 0) {
        try { env.emit?.(); } catch {}
      }
    }

    function ensureStyle() {
      if (styleEl || !doc?.head?.appendChild || typeof doc.createElement !== 'function') return;
      styleEl = doc.createElement('style');
      styleEl.dataset.agyMemoryGuardStyle = '';
      styleEl.textContent = `
        html[data-agy-memory-eco] [data-testid="conversation-view"] .animate-shimmer-text{color:var(--muted-foreground)}
        html[data-agy-memory-eco] [data-testid="conversation-view"] .animate-shimmer-text :is(.shimmer-text-mask,.shimmer-text-content){
          display:contents;
          animation:none!important;
          -webkit-mask-image:none!important;
          mask-image:none!important;
          will-change:auto;
        }
        .agy-mem-dock-pill{
          display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 7px;border-radius:6px;
          border:1px solid color-mix(in srgb,var(--agy-orb-accent,#10b981) 42%,var(--border,#3f3f46));
          background:color-mix(in srgb,var(--agy-orb-accent,#10b981) 12%,transparent);
          color:var(--foreground);font:inherit;font-size:12px;font-variant-numeric:tabular-nums;cursor:pointer;
          transition:background-color 140ms ease,transform 120ms ease;
        }
        .agy-mem-dock-pill:hover{background:color-mix(in srgb,var(--agy-orb-accent,#10b981) 20%,transparent)}
        .agy-mem-dock-pill:active{transform:scale(.96)}
      `;
      doc.head.appendChild(styleEl);
    }

    function ensureDockPillMounted(show) {
      if (!doc?.querySelector) return;
      const stripRight = doc.querySelector('.agy-composer-under-right');
      if (!show || !stripRight) {
        if (dockPillBtn) setDisplay(dockPillBtn, 'none');
        return;
      }
      ensureStyle();
      if (!dockPillBtn) {
        dockPillBtn = doc.createElement('button');
        dockPillBtn.type = 'button';
        dockPillBtn.className = 'agy-mem-dock-pill';
        dockPillBtn.dataset.testid = 'agy-memory-dock-pill';
        dockPillBtn.title = uiText('点击清理内存，右键打开内存面板', 'Click to free memory, right-click for the Memory panel');
        dockPillBtn.setAttribute('data-agy-powertools-root', 'memory-guard');
        dockDotEl = doc.createElement('span');
        dockDotEl.style.cssText = 'width:7px;height:7px;border-radius:9999px;flex:none;background:#10b981';
        dockLabelEl = doc.createElement('span');
        dockLabelEl.style.fontWeight = '600';
        dockLabelEl.textContent = '--';
        dockBadgeEl = doc.createElement('span');
        dockBadgeEl.style.cssText = 'padding:0 4px;border-radius:4px;font-size:10px;font-weight:700;background:#ef4444;color:#fff;display:none';
        dockPillBtn.appendChild(dockDotEl);
        dockPillBtn.appendChild(dockLabelEl);
        dockPillBtn.appendChild(dockBadgeEl);
        dockPillBtn.addEventListener?.('click', () => triggerBoost());
        dockPillBtn.addEventListener?.('contextmenu', e => {
          e.preventDefault?.();
          env.openManagementTab?.('memory');
        });
      }
      if (dockPillBtn.parentElement !== stripRight) {
        stripRight.insertBefore(dockPillBtn, stripRight.firstChild);
      }
      setDisplay(dockPillBtn, 'inline-flex');
    }

    function syncDom() {
      if (!doc?.documentElement) return;
      const active = isActive();
      const opts = env.options?.() || {};

      if (active && opts.memoryEcoCss) {
        ensureStyle();
        if (!doc.documentElement.hasAttribute?.('data-agy-memory-eco')) {
          doc.documentElement.setAttribute?.('data-agy-memory-eco', '');
        }
      } else if (doc.documentElement.hasAttribute?.('data-agy-memory-eco') !== false) {
        doc.documentElement.removeAttribute?.('data-agy-memory-eco');
      }

      const wantDock = active && opts.memoryOrb !== false;
      ensureDockPillMounted(wantDock);
      if (!wantDock || !dockPillBtn) return;

      const tone = toneInfo(snapshot, uiText);
      const orphansCount = snapshot?.orphans?.length || 0;
      if (lastDockAccent !== tone.color) {
        dockPillBtn.style.setProperty?.('--agy-orb-accent', tone.color);
        lastDockAccent = tone.color;
      }
      if (dockDotEl?.style && dockDotEl.style.background !== tone.color) {
        dockDotEl.style.background = tone.color;
      }
      setText(dockLabelEl, boosting
        ? uiText('清理中...', 'Cleaning...')
        : (pillFeedback || (snapshot ? formatMemShort(Number(snapshot.totalMb) || 0, opts.memoryOrbUnit || 'gb') : '--')));
      if (dockBadgeEl) {
        if (orphansCount > 0) {
          setText(dockBadgeEl, String(orphansCount));
          setDisplay(dockBadgeEl, 'inline-block');
        } else {
          setDisplay(dockBadgeEl, 'none');
        }
      }
    }

    async function refreshSnapshot(force = false) {
      if (!isActive()) return null;
      if (loadingPromise) return loadingPromise;
      const cid = env.currentId?.() || '';
      const p = Promise.resolve(env.request?.('memory.snapshot', {
        conversationId: cid,
        details: visiblePanels > 0,
        force
      }, 8000))
        .then(res => {
          if (res?.ok && !disposed) {
            snapshot = res;
            lastError = '';
            notifyChange();
          }
          return res;
        })
        .catch(err => {
          lastError = err?.message || '';
          return null;
        })
        .finally(() => {
          if (loadingPromise === p) loadingPromise = null;
        });
      loadingPromise = p;
      return p;
    }

    function pillFeedbackText(result, snap, text) {
      if (!result) return '';
      const delta = Number(result.sampledDeltaMb) || 0;
      const orphans = Number(result.killedOrphansCount) || 0;
      if (result.skippedBusy) {
        return orphans > 0
          ? text(`已清 ${orphans} 残留`, `-${orphans} orphans`)
          : text('回复中，空闲再清', 'Busy, clean idle');
      }
      const canDeepRestart = Boolean(snap?.canRestartLs && (Number(snap?.lsMb) || 0) >= LS_HEAVY_HINT_MB);
      if (result.cooldownSkipped) {
        return canDeepRestart
          ? text('已很轻 / 右键回血', 'Clean / R-click LS')
          : text('刚整理过', 'Just cleaned');
      }
      if (delta <= -BOOST_NOISE_MB) return `-${Math.round(Math.abs(delta))}M`;
      if (orphans > 0) return text(`已清 ${orphans} 残留`, `Reaped ${orphans}`);
      if (canDeepRestart) return text('已整理 / 右键回血', 'Clean / R-click LS');
      return text('已整理', 'Cleaned');
    }

    function boostSummary(result, text, snap = null) {
      const orphans = Number(result.killedOrphansCount) || 0;
      if (result.skippedBusy) {
        return orphans > 0
          ? text(`AI 正在回复，已先清理 ${orphans} 个残留进程；其余缓存待空闲后再清`, `AI is replying; reaped ${orphans} orphans first, clean caches once idle`)
          : text('当前有会话正在运行，为避免流式卡顿与无效采样，请等空闲后再执行清理', 'A session is active; wait until idle to avoid jank and mid-stream growth');
      }
      if (result.cooldownSkipped) {
        return text('刚刚整理过内存，当前无需重复清理', 'Memory was just cleaned; no repeat cleanup needed yet');
      }
      const parts = [];
      const delta = Number(result.sampledDeltaMb) || 0;
      const wals = Number(result.checkpointedWalCount) || 0;
      // Measured: memory drifts about ±20 MiB on its own within seconds, so smaller deltas are noise.
      if (delta <= -BOOST_NOISE_MB) parts.push(text(`采样占用下降 ${Math.abs(delta)} MiB，继续使用会逐渐回升`, `Sampled memory down ${Math.abs(delta)} MiB; it creeps back with use`));
      else if (delta >= BOOST_NOISE_MB) parts.push(text(`期间应用自身占用上升 ${delta} MiB`, `The app itself grew ${delta} MiB meanwhile`));
      else parts.push(text('占用变化在正常波动范围内', 'Change within normal fluctuation'));
      if (orphans) parts.push(text(`清理 ${orphans} 个残留进程`, `Reaped ${orphans} orphans`));
      if (wals) parts.push(text(
        `归并 ${wals} 个闲置日志，回收磁盘 ${result.reclaimedWalDiskMb} MiB`,
        `Merged ${wals} idle WALs, recovered ${result.reclaimedWalDiskMb} MiB on disk`
      ));
      if (delta > -BOOST_NOISE_MB && snap?.canRestartLs && (Number(snap?.lsMb) || 0) >= LS_HEAVY_HINT_MB) {
        parts.push(text(`大头在语言管家 (${formatMemDetail(snap.lsMb)})，可执行右侧「深度回血」`, `Language Server holds ${formatMemDetail(snap.lsMb)}; use Restart Language Server`));
      }
      return parts.join(text('，', ', '));
    }

    async function triggerBoost() {
      if (boosting || !isActive()) return null;
      clearPillFeedback();
      boosting = true;
      lastError = '';
      notifyChange();

      try {
        const cid = env.currentId?.() || '';
        const isBusy = isActiveTurnBusy();
        const res = await env.request?.('memory.boost', { conversationId: cid, isBusy }, 15000);
        if (res?.snapshot) snapshot = res.snapshot;
        lastBoostResult = res || null;
        boosting = false;
        showPillFeedback(pillFeedbackText(res, snapshot, uiText));
        notifyChange();
        return res;
      } catch (err) {
        boosting = false;
        lastError = err?.message || uiText('内存清理失败', 'Memory boost failed');
        showPillFeedback(uiText('清理失败', 'Failed'));
        notifyChange();
        return null;
      }
    }

    async function triggerRestartLs() {
      if (restartingLs || !isActive()) return null;
      const busyNow = env.isLanguageServerBusy?.() !== false;
      restartingLs = true;
      lastError = '';
      notifyChange();

      try {
        const res = await env.request?.('memory.restartLs', { isBusy: busyNow }, 10000);
        const previousPid = res?.lsPid;
        clearTimeout(reconnectTimer);
        clearPillFeedback();
        const deadline = Date.now() + 15_000;
        const checkReconnect = async () => {
          const fresh = await refreshSnapshot(true);
          if (disposed) return;
          const reconnected = Boolean(fresh?.lsPid && fresh.lsPid !== previousPid);
          if (!reconnected && Date.now() < deadline) {
            reconnectTimer = setTimeout(checkReconnect, 2_000);
            return;
          }
          restartingLs = false;
          if (!reconnected) lastError = uiText('暂未检测到语言管家重新启动', 'Language server restart has not been detected');
          notifyChange();
        };
        reconnectTimer = setTimeout(checkReconnect, 2_000);
        return res;
      } catch (err) {
        restartingLs = false;
        lastError = err?.message || uiText('重启语言管家失败', 'Failed to restart Language Server');
        notifyChange();
        return null;
      }
    }

    function ensurePolling() {
      const visible = isActive() && doc?.visibilityState !== 'hidden';
      const details = visible && visiblePanels > 0;
      const indicator = visible && dockPillBtn?.style.display === 'inline-flex' && dockPillBtn.isConnected !== false;
      const interval = details ? POLL_DETAILS_MS : indicator ? POLL_INDICATOR_MS : 0;
      if (interval === pollInterval) return;
      if (pollTimer !== null) clearInterval(pollTimer);
      pollTimer = null;
      const refresh = interval && (!pollInterval || interval < pollInterval);
      pollInterval = interval;
      if (!interval) return;
      if (refresh) void refreshSnapshot(true);
      pollTimer = setInterval(() => {
        if (doc?.visibilityState !== 'hidden') void refreshSnapshot();
      }, interval);
    }

    function sync() {
      syncDom();
      ensurePolling();
    }

    function renderSettingsRows(api) {
      const { h, t = s => s, text, Select, UP, XP } = api;
      const options = env.options?.() || {};
      const toggle = api.toggle || ((key, label, description) => h(UP, {
        key,
        label: t(label),
        description,
        descriptionId: description ? `agy-setting-description-${key}` : undefined,
        'data-testid': `agy-setting-row-${key}`,
        rightElement: h(XP, {
          checked: Boolean(options[key]),
          onCheckedChange: value => { void env.change?.({ [key]: value }); },
          'aria-label': t(label),
          'aria-describedby': description ? `agy-setting-description-${key}` : undefined,
          'data-testid': `agy-setting-${key}`
        })
      }));
      return [
        toggle(
          'memoryOrb',
          text('输入框下方显示内存胶囊', 'Show memory pill under the composer'),
          text('实时显示 Antigravity 内存占用和残留进程数，左键清理内存，右键打开内存优化面板。', 'Shows live Antigravity memory and orphan count; click to free memory, right-click for the Memory panel.')
        ),
        options.memoryOrb !== false && h(UP, {
          key: 'memoryOrbUnit',
          label: text('胶囊读数格式', 'Pill readout unit'),
          description: text('显示实际占用 GB 数，或按健康水位显示百分比。', 'Display actual memory in GB or percentage of healthy budget.'),
          'data-testid': 'agy-setting-row-memoryOrbUnit',
          rightElement: h(Select, {
            value: options.memoryOrbUnit || 'gb',
            onChange: u => { void env.change?.({ memoryOrbUnit: u }); },
            label: text('胶囊读数格式', 'Pill readout unit'),
            testId: 'agy-memory-orb-unit',
            items: [
              ['gb', text('实际占用 (GB)', 'Actual usage (GB)')],
              ['pct', text('水位百分比 (%)', 'Budget percentage (%)')]
            ]
          })
        }),
        toggle(
          'memoryEcoCss',
          text('省电样式（停用对话等待流光）', 'Eco mode (pause conversation shimmer)'),
          text('对话中的等待状态用静态文字显示。', 'Show the conversation waiting status as static text.')
        ),
        toggle(
          'memoryAutoCleanConsole',
          text('后台自动倾倒调试控制台滞留对象', 'Auto-discard retained CDP console objects'),
          text('每 5 分钟静默清理一次因开启远程调试接口而滞留在 V8 堆中的控制台日志引用，防止长时间挂机内存缓慢爬升。', 'Silently discard retained V8 console log references every 5 minutes so long sessions stay lean.')
        )
      ].filter(Boolean);
    }

    function renderSettingsSection(api) {
      const { h, text, settingsSection, TP } = api;
      return settingsSection(
        text('内存加速与守护', 'Memory Booster & Guard'),
        h(TP, null, ...renderSettingsRows(api))
      );
    }

    function renderPanel(api) {
      const { R, h, t, text, card, Uy, TP, active = true } = api;
      if (R?.useEffect) {
        R.useEffect(() => {
          if (!active) return;
          visiblePanels++;
          ensurePolling();
          return () => {
            visiblePanels--;
            ensurePolling();
          };
        }, [active]);
      }
      const snap = snapshot;
      const tone = toneInfo(snap, text);
      const totalMb = Number(snap?.totalMb) || 0;
      const orphans = snap?.orphans || [];
      const topProcs = snap?.topProcesses || [];
      const b = snap?.buckets || {};
      const wals = snap?.walSummary || {};
      const isTurnBusy = env.isLanguageServerBusy?.() !== false;
      const cooldownMs = Number(snap?.lsCooldownRemainingMs) || 0;
      const canRestartLs = Boolean(!restartingLs && !isTurnBusy && snap?.canRestartLs);

      const breakdownCards = [
        {
          key: 'renderer',
          title: text('界面与内置网页', 'UI & Built-in Browser'),
          mb: b.rendererMb || 0,
          color: '#3b82f6',
          desc: text('Electron 主进程、GPU 加速及多标签网页视图', 'Electron main, GPU compositor, and renderer views')
        },
        {
          key: 'ls',
          title: text('后台语言管家', 'Language Server'),
          mb: b.languageServerMb || 0,
          color: (b.languageServerMb || 0) > 2000 ? '#f59e0b' : '#10b981',
          desc: snap?.lsPid
            ? text(`Go 核心索引与会话服务 (PID ${snap.lsPid})`, `Core Go indexing & session service (PID ${snap.lsPid})`)
            : text('Go 核心索引与自动化定时服务', 'Core Go indexing & scheduled workers')
        },
        {
          key: 'mcp',
          title: text('插件与 MCP 工具', 'Plugins & MCP Servers'),
          mb: b.pluginsMcpMb || 0,
          color: '#8b5cf6',
          desc: text('常驻插件 Sidecar 与已启动的本地 MCP 子进程', 'Active plugin sidecars and local stdio MCP servers')
        },
        {
          key: 'orphans',
          title: orphans.length > 0
            ? text(`可清理残留孤儿 (${orphans.length} 个)`, `Reclaimable Orphans (${orphans.length})`)
            : text('残留孤儿与闲置日志', 'Orphans & Stale WAL Logs'),
          mb: (b.orphansMb || 0) + (wals.staleWalMb || 0),
          color: orphans.length > 0 ? '#ef4444' : '#94a3b8',
          desc: wals.staleCount > 0
            ? text(`含 ${orphans.length} 个无主进程与 ${wals.staleCount} 个闲置 WAL (${wals.staleWalMb} MB)`, `${orphans.length} orphan procs + ${wals.staleCount} idle WALs (${wals.staleWalMb} MB)`)
            : text('上次退出遗留的无主进程与未归并数据库日志', 'Unreaped processes from prior runs and unmerged SQLite WALs')
        }
      ];

      return h('div', { className: 'pt-stack', 'data-testid': 'agy-memory-panel' },
        // 1. Hero Booster Card
        card(
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('h2', { style: { margin: 0, fontSize: 15, fontWeight: 600 } }, text('内存加速与进程体检', 'Memory Booster & Process Health')),
            h('span', {
              style: {
                padding: '2px 8px',
                borderRadius: 9999,
                fontSize: 11,
                fontWeight: 600,
                background: tone.bg,
                color: tone.color
              }
            }, tone.label)),
          h('div', { style: { padding: '4px 16px 16px', display: 'flex', flexDirection: 'column', gap: 14 } },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 } },
                h('div', { className: 'pt-value', 'data-testid': 'agy-memory-total-value' },
                  snap ? formatMemDetail(totalMb) : text('正在检测...', 'Measuring...')),
                h('div', { className: 'pt-muted tabular-nums' },
                  snap
                    ? text(
                      `共 ${snap.processCount} 个相关进程（原始 RSS 合计 ${formatMemDetail(snap.rawRssMb)}，已扣除共享框架页虚高）`,
                      `${snap.processCount} processes (raw RSS ${formatMemDetail(snap.rawRssMb)}, calibrated for shared pages)`
                    )
                    : text('正在扫描当前 Antigravity 进程树与闲置会话缓存...', 'Scanning Antigravity process tree and idle session caches...')),
                lastBoostResult && h('div', {
                  style: { fontSize: 12, color: 'var(--pt-success-text, #10b981)', fontWeight: 500 },
                  'data-testid': 'agy-memory-last-boost'
                },
                  boostSummary(lastBoostResult, text, snap))),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h(Uy, {
                  variant: 'primary',
                  size: 'sm',
                  type: 'button',
                  disabled: boosting,
                  'data-testid': 'agy-memory-panel-boost',
                  onClick: () => { void triggerBoost(); }
                }, boosting ? text('正在无损清理...', 'Optimizing...') : text('一键无损加速', 'One-Click Safe Boost')),
                h(Uy, {
                  variant: 'secondary',
                  size: 'sm',
                  type: 'button',
                  disabled: !canRestartLs,
                  title: isTurnBusy
                    ? text('等待所有会话与后台任务空闲后再重启语言管家', 'All sessions and background tasks must be idle to restart')
                    : (cooldownMs > 0
                      ? text('冷却保护中，防止触发客户端连续重启熔断', 'Cooldown active to prevent max-restart lockouts')
                      : text('不关闭窗口，平滑重启体积膨胀的 language_server', 'Gracefully restart bloated language_server without closing windows')),
                  'data-testid': 'agy-memory-panel-restart-ls',
                  onClick: () => { void triggerRestartLs(); }
                }, restartingLs
                  ? text('正在重连语言管家...', 'Reconnecting...')
                  : (isTurnBusy
                    ? text('深度回血（等待全部空闲）', 'Deep Restart (Waiting for idle)')
                    : (cooldownMs > 0
                      ? text(`深度回血（冷却 ${Math.ceil(cooldownMs / 60000)}m）`, `Deep Restart (${Math.ceil(cooldownMs / 60000)}m)`)
                      : text('深度回血：重启语言管家', 'Restart Language Server')))))),
            lastError && h('div', { role: 'alert', className: 'text-error', style: { fontSize: 12 } }, lastError)),
          h(Uy, {
            variant: 'ghost',
            size: 'sm',
            type: 'button',
            'data-testid': 'agy-memory-panel-refresh',
            onClick: () => { void refreshSnapshot(true); }
          }, t('刷新'))),

        // 2. 4-Bucket Breakdown Grid
        h('div', { className: 'pt-grid2', 'data-testid': 'agy-memory-breakdown-grid' },
          ...breakdownCards.map(item => {
            const pct = totalMb > 0 ? Math.min(100, Math.round((item.mb / totalMb) * 100)) : 0;
            return h('section', { key: item.key, className: 'pt-card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 } },
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
                h('span', { style: { fontSize: 13, fontWeight: 600 } }, item.title),
                h('span', { className: 'tabular-nums', style: { fontSize: 15, fontWeight: 600 } }, formatMemDetail(item.mb))),
              h('div', { className: 'pt-bar' },
                h('span', { className: 'pt-fill', style: { width: `${pct}%`, background: item.color } })),
              h('div', { className: 'pt-muted' }, item.desc));
          })),

        // 3. Orphan Alert List (when orphans exist)
        orphans.length > 0 && card(
          text(`发现 ${orphans.length} 个可安全清理的无主残留进程`, `${orphans.length} Reclaimable Orphaned Processes Detected`),
          h('div', { className: 'pt-table-wrap', style: { padding: '0 16px 14px' } },
            h('table', { className: 'pt-table', 'data-testid': 'agy-memory-orphans-table' },
              h('thead', null,
                h('tr', null,
                  h('th', null, text('进程名称', 'Process')),
                  h('th', null, 'PID'),
                  h('th', null, text('残留原因', 'Reason')),
                  h('th', null, text('已存活', 'Uptime')),
                  h('th', { className: 'numeric' }, text('占用内存', 'Memory')))),
              h('tbody', null,
                ...orphans.map(o => h('tr', { key: o.pid },
                  h('td', { style: { fontWeight: 500 } }, o.name),
                  h('td', { className: 'tabular-nums' }, String(o.pid)),
                  h('td', { className: 'pt-muted' }, o.label),
                  h('td', { className: 'tabular-nums pt-muted' }, o.etime || '-'),
                  h('td', { className: 'numeric tabular-nums', style: { color: '#ef4444', fontWeight: 600 } }, formatMemDetail(o.rssMb)))))))),

        // 4. Top Active Processes Table
        card(
          text('Antigravity 活跃进程内存排行 (Top 10)', 'Top Active Antigravity Processes (Top 10)'),
          topProcs.length === 0
            ? h('div', { className: 'p-6 text-center pt-muted' }, text('暂无进程采样数据', 'No process data yet'))
            : h('div', { className: 'pt-table-wrap', style: { padding: '0 16px 14px' } },
                h('table', { className: 'pt-table', 'data-testid': 'agy-memory-top-table' },
                  h('thead', null,
                    h('tr', null,
                      h('th', null, text('子进程', 'Process')),
                      h('th', null, 'PID'),
                      h('th', null, text('角色说明', 'Role')),
                      h('th', null, text('运行时长', 'Uptime')),
                      h('th', { className: 'numeric' }, text('估算内存', 'Memory')))),
                  h('tbody', null,
                    ...topProcs.map(p => h('tr', { key: p.pid },
                      h('td', { style: { fontWeight: 500 } }, p.name),
                      h('td', { className: 'tabular-nums pt-muted' }, String(p.pid)),
                      h('td', { className: 'pt-muted' }, p.role),
                      h('td', { className: 'tabular-nums pt-muted' }, p.etime || '-'),
                      h('td', { className: 'numeric tabular-nums', style: { fontWeight: 500 } }, formatMemDetail(p.rssMb)))))))),

        // 5. Inline Preferences Card
        card(
          text('内存胶囊与省电设置', 'Memory Pill & Power-Saving Preferences'),
          h('div', { style: { padding: '0 16px 16px' } },
            h(TP, null, ...renderSettingsRows(api))))
      );
    }

    return {
      sync,
      refreshSnapshot,
      triggerBoost,
      triggerRestartLs,
      getSnapshot: () => snapshot,
      getLastBoost: () => lastBoostResult,
      renderPanel,
      renderSettingsSection,
      dispose() {
        disposed = true;
        if (pollTimer !== null) clearInterval(pollTimer);
        pollTimer = null;
        pollInterval = 0;
        clearTimeout(reconnectTimer);
        clearPillFeedback();
        doc?.removeEventListener?.('visibilitychange', ensurePolling);
        doc?.documentElement?.removeAttribute?.('data-agy-memory-eco');
        dockPillBtn?.remove?.();
        styleEl?.remove?.();
        dockPillBtn = null;
        styleEl = null;
        lastDockAccent = '';
      }
    };
  };
})();
