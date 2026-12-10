(() => {
  globalThis.__agyCreateSshProjects = function createSshServerTabs(env) {
    const R = globalThis.React;
    const h = R.createElement;
    const doc = typeof document !== 'undefined' ? document : null;
    const win = typeof window !== 'undefined' ? window : null;

    let disposed = false;
    let enabled = true;
    let loading = false;
    let hydrated = false;
    let switchingHost = null; // '' for local, '<host>' for ssh, null when idle
    let data = { currentHost: '', localOpen: true, localEmail: '', tabs: [], availableHosts: [], colabUsage: null };
    let lowBalanceNotified = false;

    let popoverOpen = false;
    let addDialogOpen = false;
    let managerRect = null; // anchor of the open server-manager panel; null while closed
    let skillDialogHost = null; // server whose skill-sync dialog is open (local window only)
    let skillPrompt = null; // { host, missing, total } offered after a server window opens
    let progress = null; // { host, stage, startedAt } while a server is connecting or being set up
    const skillSyncJobs = new Map(); // host -> { host, phase, uploadedBytes, totalBytes, totalCount, names, startedAt }
    const skillSyncErrors = new Map(); // host -> last background error string
    const skillSyncDoneListeners = new Set(); // fn(host, syncedNames)
    let popoverAnchorRect = null;
    let contextMenu = null; // { x, y, tab }
    let card = null; // { host, kind: 'upgrade' | 'account' | 'error', rect, message? }
    let failedHost = ''; // last server whose connection failed; its tab dot turns red until the next attempt

    const STRIP_H = 36; // Mac traffic lights sit at y=12, so 36px keeps them centred in the strip.
    const NATIVE_CAPTION_H = 30; // Antigravity's default Windows caption-button height.
    const appVersion = (typeof navigator !== 'undefined' && navigator.userAgent?.match(/Antigravity\/(\d+(?:\.\d+)+)/)?.[1]) || '';
    const maxVersion = () => String(globalThis.__agyNativeAdapter?.version || '');
    const olderThan = (a, b) => {
      const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d < 0;
      }
      return false;
    };
    const upgradePlan = tab => {
      const localMax = maxVersion();
      const serverNeeds = Boolean(tab?.serverVersion && appVersion && olderThan(tab.serverVersion, appVersion));
      const maxDisabled = Boolean(tab?.maxVersion && tab?.maxEnabled === false);
      const maxNeeds = Boolean(maxDisabled || (tab?.maxVersion && localMax && olderThan(tab.maxVersion, localMax)));
      const scope = serverNeeds && maxNeeds ? 'all' : serverNeeds ? 'server' : maxNeeds ? 'max' : 'none';
      return { serverNeeds, maxNeeds, maxDisabled, scope, localMax };
    };
    const maskEmail = email => String(email || '').replace(/^(.{1,3})[^@]*(@.*)$/, '$1•••$2');
    // Account first: models follow the signed-in account, so it explains more than an old server.
    const tabIssue = tab => {
      if (!tab.open) return '';
      if (tab.email && data.localEmail && tab.email !== data.localEmail && !tab.ignoreAccount) return 'account';
      if (upgradePlan(tab).scope !== 'none') return 'upgrade';
      return '';
    };

    let overlayRoot = null;
    let overlayMount = null;
    const listeners = new Set();
    const emit = () => { for (const fn of listeners) { try { fn(); } catch {} } };

    const styleEl = doc?.createElement ? doc.createElement('style') : null;
    if (styleEl && doc?.head) {
      styleEl.setAttribute('data-agy-ssh-tabs-style', '1');
      styleEl.textContent = `
        @keyframes agy-ssh-tab-spin { to { transform: rotate(360deg); } }
        @keyframes agy-ssh-progress-slide { to { background-position: 28px 0; } }
        .agy-ssh-progress {
          position: fixed;
          top: ${STRIP_H - 2}px;
          left: 0;
          right: 0;
          z-index: 31;
          height: 2px;
          background: color-mix(in srgb, var(--primary, #3b82f6) 18%, transparent);
          pointer-events: none;
        }
        .agy-ssh-progress-bar {
          height: 100%;
          background: repeating-linear-gradient(90deg, var(--primary, #3b82f6) 0 14px, color-mix(in srgb, var(--primary, #3b82f6) 55%, transparent) 14px 28px);
          background-size: 28px 100%;
          animation: agy-ssh-progress-slide 0.7s linear infinite;
          transition: width 0.4s ease;
        }
        .agy-ssh-progress-label {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          flex-shrink: 1;
          min-width: 0;
          height: 22px;
          margin-left: 8px;
          padding: 0 10px 0 8px;
          border: 0;
          border-radius: 999px;
          background: color-mix(in srgb, var(--primary, #3b82f6) 11%, transparent);
          color: var(--primary, #3b82f6);
          font-family: inherit;
          font-size: 11.5px;
          font-weight: 500;
          white-space: nowrap;
        }
        button.agy-ssh-progress-label { cursor: pointer; }
        button.agy-ssh-progress-label:hover { background: color-mix(in srgb, var(--primary, #3b82f6) 18%, transparent); }
        .agy-ssh-progress-label > span:last-child { overflow: hidden; text-overflow: ellipsis; }
        @media (prefers-reduced-motion: reduce) { .agy-ssh-progress-bar { animation: none; } }
        /* shortcut: only the app's top container is resized; other 100vh/dvh descendants (none in 2.37) would overflow by the strip height. */
        html[data-agy-ssh-strip] #root { height: 100dvh; padding-top: ${STRIP_H}px; box-sizing: border-box; }
        html[data-agy-ssh-strip] #root > div:first-of-type { height: 100% !important; }
        .agy-ssh-strip {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          z-index: 30;
          height: ${STRIP_H}px;
          box-sizing: border-box;
          display: flex;
          align-items: center;
          gap: 2px;
          min-width: 0;
          padding: 0 8px;
          background: linear-gradient(var(--secondary), var(--secondary)), var(--background);
          border-bottom: 1px solid var(--border);
          color: var(--foreground);
          -webkit-app-region: drag;
          app-region: drag;
          user-select: none;
        }
        .agy-ssh-strip[data-mac="true"] { padding-left: 84px; }
        /* Windows/Linux: the strip is a drag region, so it must end before the native caption buttons or it eats their clicks (#98).
           Antigravity 2.37 leaves env(titlebar-area-*) unset, so fall back to three 46px Windows caption buttons. */
        .agy-ssh-strip:not([data-mac="true"]) { right: max(138px, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw))); }
        .agy-ssh-strip button { -webkit-app-region: no-drag; app-region: no-drag; }
        .agy-ssh-tab-scroll {
          display: flex;
          align-items: center;
          gap: 2px;
          min-width: 0;
          overflow-x: auto;
          scrollbar-width: none;
        }
        .agy-ssh-tab-scroll::-webkit-scrollbar { display: none; }
        .agy-ssh-sep { width: 1px; height: 16px; background: var(--border); margin: 0 3px; flex: none; }
        .agy-ssh-tab {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 28px;
          padding: 0 10px;
          border: 0;
          border-radius: 7px;
          background: transparent;
          color: var(--muted-foreground);
          font: inherit;
          font-size: 12.5px;
          font-weight: 500;
          line-height: 1;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          transition: background 110ms ease, color 110ms ease;
        }
        .agy-ssh-tab:hover:not(:disabled) {
          background: color-mix(in srgb, var(--background) 58%, transparent);
          color: var(--foreground);
        }
        .agy-ssh-tab[data-active="true"] {
          background: var(--background);
          color: var(--foreground);
          font-weight: 600;
          box-shadow: 0 0 0 1px var(--border), 0 1px 2px rgba(0, 0, 0, 0.06);
        }
        .agy-ssh-tab:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
        .agy-ssh-tab-add {
          gap: 5px;
          height: 26px;
          margin-left: 4px;
          padding-inline: 10px;
          color: var(--primary);
          font-weight: 600;
          background: color-mix(in srgb, var(--primary) 10%, transparent);
          box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary) 30%, transparent);
        }
        .agy-ssh-tab-add:hover:not(:disabled) { color: var(--primary); background: color-mix(in srgb, var(--primary) 17%, transparent); }
        .agy-ssh-tab-group { display: inline-flex; align-items: center; flex: none; border-radius: 7px; }
        .agy-ssh-tab-group:has(> .agy-ssh-tab[data-active="true"]) { background: var(--background); box-shadow: 0 0 0 1px var(--border), 0 1px 2px rgba(0, 0, 0, 0.06); }
        .agy-ssh-tab-group > .agy-ssh-tab[data-active="true"] { box-shadow: none; }
        .agy-ssh-tab-group > .agy-ssh-tab { padding-right: 4px; }
        .agy-ssh-tab-name { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
        .agy-ssh-tab-pin { display: inline-flex; color: var(--muted-foreground); opacity: 0.7; }
        .agy-ssh-badge {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          height: 17px;
          padding: 0 6px;
          border: 0;
          border-radius: 999px;
          font: inherit;
          font-size: 10.5px;
          font-weight: 600;
          cursor: pointer;
          -webkit-app-region: no-drag;
          app-region: no-drag;
        }
        .agy-ssh-badge[data-kind="upgrade"] { color: var(--warning, #ac830b); background: color-mix(in srgb, var(--warning, #ac830b) 14%, transparent); }
        .agy-ssh-badge[data-kind="account"] { color: var(--error, #ef4444); background: color-mix(in srgb, var(--error, #ef4444) 14%, transparent); }
        .agy-ssh-badge[data-kind="colab"] { color: #b4570a; background: color-mix(in srgb, #e8710a 14%, transparent); }
        .agy-ssh-colab-mark { display: inline-flex; flex: none; }
        .agy-ssh-steps { display: flex; flex-direction: column; gap: 14px; padding: 10px 18px 16px; }
        .agy-ssh-step { display: flex; gap: 10px; }
        .agy-ssh-step-num {
          display: inline-flex; align-items: center; justify-content: center; flex: none;
          width: 20px; height: 20px; border-radius: 999px; margin-top: 1px;
          background: color-mix(in srgb, var(--primary) 12%, transparent); color: var(--primary); font-size: 11px; font-weight: 700;
        }
        .agy-ssh-step-num[data-done] { background: var(--success, #16a34a); color: #fff; }
        .agy-ssh-step-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }
        .agy-ssh-step[data-off] .agy-ssh-step-body { opacity: 0.45; pointer-events: none; }
        .agy-ssh-warn {
          display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px;
          background: color-mix(in srgb, var(--warning, #ac830b) 13%, transparent); font-size: 12px;
        }
        .agy-ssh-acct { display: flex; align-items: center; gap: 10px; padding: 9px 11px; border: 1px solid var(--border); border-radius: 9px; }
        .agy-ssh-gpus { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
        .agy-ssh-gpu {
          display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 9px 10px;
          border: 1px solid var(--border); border-radius: 9px; background: var(--background); color: var(--foreground);
          font: inherit; text-align: left; cursor: pointer;
        }
        .agy-ssh-gpu[aria-checked="true"] { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary) inset; }
        .agy-ssh-gpu:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
        .agy-ssh-gpu b { font-size: 13.5px; }
        .agy-ssh-gpu span { font-size: 11px; color: var(--muted-foreground); }
        .agy-ssh-check { display: flex; align-items: center; gap: 8px; font-size: 12px; cursor: pointer; }
        .agy-ssh-code { padding: 6px 8px; border-radius: 6px; background: var(--secondary); font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; user-select: text; }
        .agy-ssh-card-kv { display: grid; grid-template-columns: minmax(52px, max-content) 1fr; gap: 4px 12px; color: var(--muted-foreground); }
        .agy-ssh-card-kv > span { white-space: nowrap; }
        .agy-ssh-card-kv b { color: var(--foreground); font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
        .agy-ssh-card-note { color: var(--muted-foreground); font-size: 11.5px; line-height: 1.5; }
        .agy-ssh-tab:disabled { opacity: 0.65; cursor: default; }
        .agy-ssh-tab-dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          flex-shrink: 0;
        }
        .agy-ssh-tab-dot[data-state="open"] { background: var(--success, #22c55e); box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--success, #22c55e) 22%, transparent); }
        .agy-ssh-tab-dot[data-state="failed"] { background: var(--error, #ef4444); box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--error, #ef4444) 22%, transparent); }
        .agy-ssh-tab-dot[data-state="closed"] {
          background: transparent;
          border: 1.5px solid var(--muted-foreground);
          opacity: 0.65;
        }
        .agy-ssh-card-detail {
          margin: 0;
          padding: 6px 8px;
          border-radius: 6px;
          background: var(--secondary);
          color: var(--muted-foreground);
          font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace;
          white-space: pre-wrap;
          word-break: break-word;
          max-height: 96px;
          overflow-y: auto;
          user-select: text;
        }
        .agy-ssh-section { padding: 2px 4px 0; color: var(--muted-foreground); font-size: 11px; font-weight: 500; }
        .agy-ssh-chip { flex-shrink: 0; padding: 1px 7px; border-radius: 999px; font-size: 10.5px; color: var(--muted-foreground); background: var(--secondary); }
        .agy-ssh-chip[data-open] { color: var(--success, #16a34a); background: color-mix(in srgb, var(--success, #16a34a) 13%, transparent); }
        .agy-ssh-tab-spinner {
          width: 9px;
          height: 9px;
          border-radius: 999px;
          border: 1.5px solid color-mix(in srgb, var(--primary) 30%, transparent);
          border-top-color: var(--primary);
          animation: agy-ssh-tab-spin 0.75s linear infinite;
          flex-shrink: 0;
        }
        .agy-ssh-tab-close {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 17px;
          height: 20px;
          padding: 0;
          border: 0;
          background: transparent;
          cursor: pointer;
          border-radius: 4px;
          color: var(--muted-foreground);
          opacity: 0.55;
          font-size: 11px;
          line-height: 1;
        }
        @media (prefers-reduced-motion: reduce) {
          .agy-ssh-tab { transition: none; }
          .agy-ssh-tab-spinner { animation: none; }
        }
        .agy-ssh-tab:hover .agy-ssh-tab-close,
        .agy-ssh-tab[data-active="true"] .agy-ssh-tab-close { opacity: 0.85; }
        .agy-ssh-tab-close:hover {
          opacity: 1 !important;
          background: color-mix(in srgb, var(--foreground) 12%, transparent);
          color: var(--foreground);
        }
        .agy-ssh-popover-mask {
          position: fixed;
          inset: 0;
          z-index: 2147482600;
          background: transparent;
          -webkit-app-region: no-drag;
          app-region: no-drag;
        }
        .agy-ssh-popover {
          position: fixed;
          z-index: 2147482601;
          width: min(340px, 92vw);
          border-radius: 12px;
          border: 1px solid var(--border);
          background: var(--popover, var(--card, var(--background)));
          -webkit-backdrop-filter: blur(18px);
          backdrop-filter: blur(18px);
          color: var(--foreground);
          box-shadow: 0 14px 38px rgba(0, 0, 0, 0.24);
          padding: 10px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          font-size: 12.5px;
          -webkit-app-region: no-drag;
          app-region: no-drag;
        }
        .agy-ssh-pop-input {
          width: 100%;
          height: 31px;
          padding: 0 9px;
          border-radius: 7px;
          border: 1px solid var(--border);
          background: var(--background);
          color: var(--foreground);
          font: inherit;
          font-size: 12px;
          outline: none;
        }
        .agy-ssh-pop-input:focus { border-color: var(--primary); }
        .agy-ssh-pop-btn {
          height: 31px;
          padding: 0 11px;
          border-radius: 7px;
          border: 1px solid var(--primary);
          background: var(--primary);
          color: var(--primary-foreground);
          font: inherit;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
        }
        .agy-ssh-pop-btn:disabled { opacity: 0.5; cursor: default; }
        .agy-ssh-host-list {
          display: flex;
          flex-direction: column;
          gap: 2px;
          max-height: 210px;
          overflow-y: auto;
        }
        .agy-ssh-host-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          width: 100%;
          padding: 6px 8px;
          border: 0;
          border-radius: 7px;
          background: transparent;
          color: var(--foreground);
          font: inherit;
          font-size: 12px;
          text-align: left;
          cursor: pointer;
        }
        .agy-ssh-host-row:hover { background: var(--secondary); }
        .agy-ssh-link-btn {
          padding: 2px 6px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: var(--primary);
          font: inherit;
          font-size: 12px;
          cursor: pointer;
        }
        .agy-ssh-link-btn:hover { background: var(--secondary); }
        .agy-ssh-dialog-mask {
          position: fixed;
          inset: 0;
          z-index: 2147482700;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(0, 0, 0, 0.38);
          -webkit-app-region: no-drag;
          app-region: no-drag;
        }
        .agy-ssh-dialog {
          width: min(560px, 94vw);
          max-height: 92vh;
          overflow-y: auto;
          border-radius: 14px;
          border: 1px solid var(--border);
          background: var(--popover, var(--card, var(--background)));
          -webkit-backdrop-filter: blur(18px);
          backdrop-filter: blur(18px);
          color: var(--foreground);
          box-shadow: 0 24px 64px rgba(0, 0, 0, 0.32);
          font-size: 12.5px;
        }
        .agy-ssh-dialog-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 18px 4px; }
        .agy-ssh-dialog-title { margin: 0; font-size: 15px; font-weight: 600; }
        .agy-ssh-dialog-sub { margin: 3px 0 0; color: var(--muted-foreground); font-size: 12px; }
        .agy-ssh-dialog-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px 14px; padding: 12px 18px 16px; }
        .agy-ssh-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
        .agy-ssh-dialog .agy-ssh-pop-input { box-sizing: border-box; }
        .agy-ssh-field[data-wide] { grid-column: 1 / -1; }
        .agy-ssh-field > label, .agy-ssh-field-label { font-weight: 500; }
        .agy-ssh-field-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .agy-ssh-hint { color: var(--muted-foreground); font-size: 11.5px; }
        .agy-ssh-host-port { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 14px; }
        .agy-ssh-seg { display: inline-flex; padding: 2px; border: 1px solid var(--border); border-radius: 8px; background: var(--background); }
        .agy-ssh-seg > button {
          height: 26px;
          padding: 0 14px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: var(--foreground);
          font: inherit;
          font-size: 12px;
          cursor: pointer;
        }
        .agy-ssh-seg > button[aria-checked="true"] { background: var(--primary); color: var(--primary-foreground); }
        .agy-ssh-seg > button:focus-visible, .agy-ssh-link-btn:focus-visible, .agy-ssh-btn-ghost:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
        .agy-ssh-dialog-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--border); }
        .agy-ssh-btn-ghost {
          height: 31px;
          padding: 0 13px;
          border-radius: 7px;
          border: 1px solid var(--border);
          background: var(--secondary);
          color: var(--foreground);
          font: inherit;
          font-size: 12px;
          cursor: pointer;
          white-space: nowrap;
        }
        .agy-ssh-btn-ghost:disabled { opacity: 0.5; cursor: default; }
        .agy-ssh-ctx-menu {
          position: fixed;
          z-index: 2147482650;
          min-width: 196px;
          padding: 4px;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--popover, var(--card, var(--background)));
          -webkit-backdrop-filter: blur(18px);
          backdrop-filter: blur(18px);
          color: var(--foreground);
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.24);
          display: flex;
          flex-direction: column;
          gap: 1px;
          font-size: 12px;
          -webkit-app-region: no-drag;
          app-region: no-drag;
        }
        .agy-ssh-ctx-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          width: 100%;
          padding: 6px 9px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: var(--foreground);
          font: inherit;
          font-size: 12px;
          text-align: left;
          cursor: pointer;
        }
        .agy-ssh-ctx-item:hover:not(:disabled) { background: var(--secondary); }
        .agy-ssh-ctx-item:disabled { opacity: 0.45; cursor: default; }
        .agy-ssh-ctx-danger { color: var(--error, #ef4444); }
        .agy-skill-dialog { width: min(680px, 94vw); }
        .agy-skill-body { display: flex; flex-direction: column; gap: 8px; padding: 10px 18px 14px; }
        .agy-skill-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .agy-skill-tools .agy-ssh-pop-input { flex: 1 1 180px; width: auto; height: 29px; box-sizing: border-box; }
        .agy-skill-list { max-height: min(52vh, 460px); overflow-y: auto; border: 1px solid var(--border); border-radius: 10px; }
        .agy-skill-row { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto auto; gap: 4px 10px; align-items: center; padding: 7px 10px; border-bottom: 1px solid var(--border); cursor: pointer; }
        .agy-skill-row:last-child { border-bottom: 0; }
        .agy-skill-row:hover { background: color-mix(in srgb, var(--foreground) 5%, transparent); }
        .agy-skill-row input { margin: 0; accent-color: var(--primary); }
        .agy-skill-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .agy-skill-desc { grid-column: 2 / -1; color: var(--muted-foreground); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .agy-skill-size { color: var(--muted-foreground); font-size: 11px; white-space: nowrap; }
        .agy-skill-size[data-big] { color: var(--warning, #ac830b); font-weight: 600; }
        .agy-skill-progress { display: flex; flex-direction: column; gap: 6px; padding: 9px 11px; border-radius: 9px; background: color-mix(in srgb, var(--primary, #3b82f6) 10%, transparent); border: 1px solid color-mix(in srgb, var(--primary, #3b82f6) 26%, transparent); font-size: 12px; }
        .agy-skill-progress-head { display: flex; align-items: center; gap: 7px; color: var(--primary, #3b82f6); font-weight: 500; }
        .agy-skill-progress-track { height: 5px; border-radius: 999px; background: color-mix(in srgb, var(--primary, #3b82f6) 18%, transparent); overflow: hidden; }
        .agy-skill-progress-fill { height: 100%; border-radius: 999px; background: var(--primary, #3b82f6); transition: width 0.25s ease; }
        .agy-ssh-chip[data-state="different"] { color: var(--warning, #ac830b); background: color-mix(in srgb, var(--warning, #ac830b) 14%, transparent); }
        .agy-srv-panel { width: min(560px, 94vw); max-height: calc(100vh - ${STRIP_H + 24}px); overflow-y: auto; box-sizing: border-box; padding: 12px; gap: 10px; }
        .agy-srv-panel-head { display: flex; align-items: center; justify-content: space-between; font-size: 13.5px; }
        .agy-srv { display: flex; flex-direction: column; gap: 8px; font-size: 12.5px; color: var(--foreground); }
        .agy-srv-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .agy-srv-bar .agy-ssh-pop-input { flex: 1 1 160px; width: auto; height: 29px; box-sizing: border-box; }
        .agy-srv-bar .agy-ssh-pop-btn, .agy-srv-bar .agy-ssh-btn-ghost { height: 29px; }
        .agy-srv-note { color: var(--muted-foreground); font-size: 11.5px; line-height: 1.5; }
        .agy-srv-row { display: flex; flex-direction: column; gap: 4px; padding: 9px 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--card, var(--background)); }
        .agy-srv-row[data-dim] { opacity: 0.62; }
        .agy-srv-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
        .agy-srv-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .agy-srv-actions { margin-left: auto; display: inline-flex; flex-shrink: 0; gap: 2px; }
        .agy-srv-actions .agy-ssh-link-btn { padding: 2px 5px; font-size: 11.5px; }
        .agy-srv-actions .agy-ssh-link-btn:disabled { opacity: 0.5; cursor: default; }
        .agy-srv-sub { color: var(--muted-foreground); font-size: 11.5px; overflow-wrap: anywhere; }
        .agy-srv-res { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 11.5px; color: var(--muted-foreground); }
        .agy-srv-res b { color: var(--foreground); font-weight: 600; }
        .agy-srv-res b[data-level="busy"] { color: var(--warning, #ac830b); }
        .agy-srv-res b[data-level="idle"] { color: var(--success, #16a34a); }
        .agy-srv-conv { display: flex; gap: 6px; font-size: 11.5px; min-width: 0; }
        .agy-srv-conv > span:nth-child(2) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
        .agy-srv-conv > span:last-child { margin-left: auto; flex-shrink: 0; color: var(--muted-foreground); }
        .agy-srv-conv [data-state] { flex-shrink: 0; font-weight: 600; }
        .agy-srv-conv [data-state="running"] { color: var(--primary); }
        .agy-srv-conv [data-state="done"] { color: var(--success, #16a34a); }
        .agy-srv-conv [data-state="error"] { color: var(--error, #ef4444); }
        .agy-srv-conv [data-state="stalled"] { color: var(--warning, #ac830b); }
        .agy-srv-edit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 72px; gap: 6px; margin-top: 4px; }
        .agy-srv-edit .agy-ssh-pop-input { box-sizing: border-box; height: 29px; }
        .agy-srv-edit > :first-child, .agy-srv-edit > .agy-srv-edit-foot { grid-column: 1 / -1; }
        .agy-srv-edit-foot { display: flex; justify-content: flex-end; align-items: center; gap: 6px; }
      `;
      doc.head.appendChild(styleEl);
    }

    function currentSshHostFromWindow() {
      const title = doc?.title || '';
      const m = title.replace(/^\(\d+\)\s+/, '').trim().match(/\((?:SSH|ssh):\s*([^)]+)\)\s*$/)
        || title.replace(/^\(\d+\)\s+/, '').trim().match(/\[(?:SSH|ssh):\s*([^\]]+)\]\s*$/);
      return m ? m[1].trim() : '';
    }

    async function refreshData() {
      if (loading || disposed || !enabled) return data;
      loading = true;
      try {
        const res = await env.request('sshTabs.list', {}, 10000);
        if (res?.ok) {
          data = {
            currentHost: typeof res.currentHost === 'string' ? res.currentHost : currentSshHostFromWindow(),
            localOpen: res.localOpen !== false,
            localEmail: typeof res.localEmail === 'string' ? res.localEmail : '',
            tabs: Array.isArray(res.tabs) ? res.tabs : [],
            availableHosts: Array.isArray(res.availableHosts) ? res.availableHosts : [],
            colabUsage: res.colabUsage && Number.isFinite(res.colabUsage.balance) ? res.colabUsage : null
          };
          hydrated = true;
          const usage = data.colabUsage;
          // Told once, by the local window only, so several open windows do not repeat it.
          if (usage && usage.balance < 50 && !data.currentHost && !lowBalanceNotified && data.tabs.some(tab => tab.colab && tab.open)) {
            lowBalanceNotified = true;
            const hours = usage.ratePerHour > 0 ? Math.floor(usage.balance / usage.ratePerHour) : 0;
            env.notify?.({
              title: env.uiText(`Colab 额度只剩 ${Math.max(0, Math.round(usage.balance))} CU`, `Colab has ${Math.max(0, Math.round(usage.balance))} compute units left`),
              message: env.uiText(
                `${hours ? `按现在的速度还能跑约 ${hours} 小时，` : ''}用完后正在跑的训练会被中断。`,
                `${hours ? `About ${hours} h at the current rate. ` : ''}Running training stops when it runs out.`
              )
            });
          }
          // A window that loaded mid-connection missed the pushed steps; one that missed the end drops the bar here.
          if (res.progress?.host) setProgress(String(res.progress.host), String(res.progress.stage));
          else if (progress && PROGRESS_STAGES[progress.stage][0] === 4) progress = null;
          if (Array.isArray(res.skillSyncs)) {
            const seen = new Set();
            for (const item of res.skillSyncs) {
              const hName = String(item?.host || '');
              if (!hName) continue;
              seen.add(hName);
              const prev = skillSyncJobs.get(hName);
              skillSyncJobs.set(hName, {
                host: hName,
                phase: String(item.phase || 'uploading'),
                uploadedBytes: Number(item.uploadedBytes) || 0,
                totalBytes: Number(item.totalBytes) || 0,
                totalCount: Number(item.totalCount) || 0,
                names: Array.isArray(item.names) ? item.names : [],
                startedAt: prev?.startedAt || Number(item.startedAt) || Date.now()
              });
            }
            for (const hName of [...skillSyncJobs.keys()]) {
              if (!seen.has(hName)) skillSyncJobs.delete(hName);
            }
          }
          emit();
        }
      } catch {
        data = { ...data, currentHost: data.currentHost || currentSshHostFromWindow() };
      } finally {
        loading = false;
      }
      return data;
    }

    // step, bar width in percent, zh, en
    const PROGRESS_STAGES = {
      colab: [1, 4, '开一台 Colab 机器并挂载 Google Drive', 'Starting a Colab runtime and mounting Google Drive'],
      mount: [1, 12, '等待你在浏览器里允许 Drive 访问', 'Waiting for you to allow Drive access in the browser'],
      wslInstall: [1, 18, '在 WSL 内安装 openssh-server', 'Installing openssh-server inside WSL'],
      prepare: [1, 12, '检查服务器网络和环境', 'Checking the server network and environment'],
      connect: [2, 45, '连接服务器并启动远端服务', 'Connecting and starting the remote service'],
      window: [3, 75, '打开远端窗口', 'Opening the remote window'],
      sync: [4, 90, '检查并同步远端的 Antigravity Max', 'Checking and syncing Antigravity Max on the server'],
      restart: [4, 95, '重启远端服务并重新连接', 'Restarting the remote service and reconnecting']
    };
    function setProgress(host, stage) {
      if (!Object.hasOwn(PROGRESS_STAGES, stage)) {
        if (progress?.host !== host) return;
        progress = null;
      } else {
        progress = { host, stage, startedAt: progress?.host === host ? progress.startedAt : Date.now() };
      }
      emit();
    }

    // A server never seen before shows its fingerprint; the password is sent only once the user accepts it.
    async function confirmHostKey(entry) {
      const uiText = env.uiText;
      const probe = await env.request('ssh.hostKey', entry, 75000);
      if (probe?.known) return '';
      const ok = globalThis.confirm?.(uiText(
        `第一次连接 ${entry.host}，它的服务器指纹是：\n\n${probe?.fingerprint}\n\n请和服务器提供方（云控制台或管理员）给的指纹核对，一致再点「确定」。确定后才会发送密码。`,
        `First connection to ${entry.host}. Its host key fingerprint is:\n\n${probe?.fingerprint}\n\nCompare it with the one from your provider (cloud console or admin) and press OK only if they match. The password is sent only after that.`
      )) === true;
      if (!ok) throw new Error(uiText('已取消：没有确认服务器指纹，密码没有发送', 'Cancelled: the fingerprint was not confirmed, so the password was not sent'));
      return probe.fingerprint;
    }

    async function handleSwitch(targetHost, configFile = '', gpu) {
      const normTarget = String(targetHost || '').trim();
      const curHost = data.currentHost || currentSshHostFromWindow();
      if (normTarget === curHost || switchingHost !== null) return;
      const target = [...data.availableHosts, ...data.tabs].find(item => item.host === normTarget && item.colab);
      if (!curHost && target?.colab && !target.open && !target.colab.running && gpu === undefined) {
        popoverOpen = false;
        contextMenu = null;
        managerRect = null;
        card = { host: normTarget, kind: 'boot', configFile: configFile || target.configFile, gpu: target.colab.gpu,
          rect: doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]')?.getBoundingClientRect?.() };
        emit();
        return;
      }
      switchingHost = normTarget;
      if (failedHost === normTarget) failedHost = '';
      // A server whose window is not open yet takes a while: show the bar at once, the host reports the later steps.
      if (normTarget && !data.tabs.some(tab => tab.host === normTarget && tab.open)) setProgress(normTarget, 'prepare');
      popoverOpen = false;
      contextMenu = null;
      card = null;
      managerRect = null;
      emit();
      try {
        // The host allows 20 s of network setup, 40 s for the native connection and 4.5 s for the window;
        // a Colab runtime is started and its Drive mounted first, which may take a few minutes.
        const res = await env.request('sshTabs.switch', { host: normTarget, configFile, ...(gpu ? { gpu } : {}) }, target || gpu ? 900000 : 90000);
        // The runtime is up, but its Drive needs the user to allow access in the browser first.
        if (res?.needsDriveConsent !== undefined) {
          setProgress(normTarget, 'mount');
          void openExternal(res.needsDriveConsent);
          card = { host: normTarget, kind: 'drive', configFile, url: res.needsDriveConsent, rect: doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]')?.getBoundingClientRect?.() };
          await refreshData();
          return;
        }
        if (res?.needsWslSshd) {
          card = {
            host: normTarget,
            kind: 'wslSshd',
            configFile,
            distro: res.needsWslSshd.distro,
            packageManager: res.needsWslSshd.packageManager,
            installCommand: res.needsWslSshd.installCommand,
            rect: doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]')?.getBoundingClientRect?.()
          };
          await refreshData();
          return;
        }
        await refreshData();
      } catch (err) {
        // A card, not a toast: it stays until read, says why, and offers a retry.
        failedHost = normTarget;
        const anchor = doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]');
        card = { host: normTarget, kind: 'error', configFile, gpu, message: err?.message || String(err), rect: anchor?.getBoundingClientRect?.() };
        void refreshData();
      } finally {
        switchingHost = null;
        // Setting up the server after its window opens ('sync', 'restart') is ended by the host, not by this request.
        // 'mount' stays until the Drive consent finishes, which this window drives from its card.
        if (progress?.host === normTarget && progress.stage !== 'mount' && PROGRESS_STAGES[progress.stage]?.[0] < 4) progress = null;
        emit();
      }
    }

    const openExternal = url => { try { win?.open?.(url, '_blank', 'noopener,noreferrer'); } catch {} };

    // The user allowed Drive in the browser; release the waiting mount and continue the same connection.
    async function continueDriveMount(host) {
      card = null;
      emit();
      try {
        const res = await env.request('colab.mountContinue', { host }, 200000);
        if (res?.needsConsent !== undefined) {
          void openExternal(res.needsConsent);
          card = { host, kind: 'drive', url: res.needsConsent, rect: doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]')?.getBoundingClientRect?.() };
          emit();
          return;
        }
        if (res?.mounted) {
          progress = null;
          await handleSwitch(host);
          return;
        }
        throw Error(res?.failed || env.uiText('挂载 Google Drive 没有完成', 'Mounting Google Drive did not finish'));
      } catch (err) {
        failedHost = host;
        card = { host, kind: 'error', message: err?.message || String(err), rect: doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]')?.getBoundingClientRect?.() };
        emit();
      }
    }

    async function installWslSshd(info) {
      const host = String(info?.host || '').trim();
      if (!host || switchingHost !== null) return;
      switchingHost = host;
      if (failedHost === host) failedHost = '';
      card = null;
      setProgress(host, 'wslInstall');
      emit();
      let installed = false;
      try {
        await env.request('sshTabs.installWslSshd', { host }, 320000);
        installed = true;
      } catch (err) {
        failedHost = host;
        const anchor = doc?.querySelector?.('[data-testid="agy-ssh-tab-add"]');
        card = {
          host,
          kind: 'error',
          configFile: info.configFile || '',
          title: env.uiText(`无法为 ${info.distro || host} 安装 openssh-server`, `Couldn't install openssh-server in ${info.distro || host}`),
          message: err?.message || String(err),
          onRetry: () => installWslSshd(info),
          rect: anchor?.getBoundingClientRect?.()
        };
        void refreshData();
      } finally {
        switchingHost = null;
        if (!installed && progress?.host === host) progress = null;
        emit();
      }
      if (!installed) return;
      if (typeof info?.onInstalled === 'function') {
        progress = null;
        emit();
        await info.onInstalled();
        return;
      }
      await handleSwitch(host, info.configFile || '');
    }

    async function handleCloseTab(host, mode = 'window', keepPinnedTab = false) {
      contextMenu = null;
      emit();
      try {
        const res = await env.request('sshTabs.close', { host, mode, keepPinnedTab }, 20000);
        if (mode === 'window' && res?.closedWindow) {
          env.notify?.({
            title: env.uiText(`已关闭 ${host} 本地窗口`, `Closed ${host} window`),
            message: env.uiText('远端 Antigravity 对话仍在服务器后台继续运行', 'Remote Antigravity sessions keep running on the server')
          });
        }
        await refreshData();
      } catch (err) {
        env.notify?.({
          title: env.uiText('关闭服务器标签失败', 'Failed to close tab'),
          message: err?.message || String(err)
        });
      }
    }

    async function handleTogglePin(tab) {
      contextMenu = null;
      emit();
      try {
        await env.request('sshTabs.pin', { host: tab.host, pinned: !tab.pinned }, 10000);
        await refreshData();
      } catch (err) {
        env.notify?.({ title: env.uiText('操作失败', 'Operation failed'), message: err?.message || '' });
      }
    }

    // shortcut: the password is the second line or the last token after the destination; extend if users paste other layouts.
    function pastedPassword(text, parsed) {
      if (!parsed?.valid || !parsed.hadTrailing || parsed.proxyJump || parsed.identityFile) return '';
      const lines = String(text).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const tokens = (lines[0] || '').split(/\s+/);
      const candidate = lines.length > 1 ? lines[1] : tokens.at(-1);
      return candidate && !candidate.includes(parsed.host) && !/\s/.test(candidate) ? candidate : '';
    }

    function AddHostPopover({ anchorRect, onClose }) {
      const uiText = env.uiText;
      const [rawInput, setRawInput] = R.useState('');
      const [submitting, setSubmitting] = R.useState(false);
      const [errMsg, setErrMsg] = R.useState('');

      const parsedCmd = R.useMemo(() => {
        if (typeof parseSshCommand !== 'function') return null;
        return parseSshCommand(rawInput);
      }, [rawInput]);

      const query = rawInput.trim().toLowerCase();
      const filteredHosts = R.useMemo(() => {
        const known = new Map(data.availableHosts.map(item => [item.host, item]));
        for (const item of data.tabs) if (!known.has(item.host)) known.set(item.host, item);
        const hosts = [...known.values()];
        if (!query || parsedCmd) return hosts;
        return hosts.filter(item =>
          item.host.toLowerCase().includes(query) || (item.detail && item.detail.toLowerCase().includes(query))
        );
      }, [query, parsedCmd, data]);

      const submitConnect = async () => {
        const trimmed = rawInput.trim();
        if (!trimmed || submitting) return;
        setSubmitting(true);
        setErrMsg('');
        try {
          let targetHost = trimmed;
          if (parsedCmd) {
            if (!parsedCmd.valid) {
              throw new Error(uiText('SSH 命令格式有误，请检查端口与主机地址', 'Invalid SSH command format'));
            }
            const needSaveConfig = Boolean(parsedCmd.port && parsedCmd.port !== 22)
              || Boolean(parsedCmd.identityFile)
              || Boolean(parsedCmd.proxyJump)
              || Boolean(parsedCmd.forwardAgent);
            const password = pastedPassword(trimmed, parsedCmd);
            let keyed = null;
            if (password) {
              // Used once to install Max's SSH key; never stored. Later setup (network, Node, Max) needs a password-free login.
              const target = { alias: parsedCmd.suggestedAlias, host: parsedCmd.host, user: parsedCmd.user, port: parsedCmd.port || 22 };
              const hostKeyFingerprint = await confirmHostKey(target);
              keyed = await env.request('ssh.installKey', { ...target, password, hostKeyFingerprint }, 60000).catch(err => {
                env.notify?.({ title: uiText('未能自动配置免密登录', 'Could not set up key login'), message: err?.message || '' });
                return null;
              });
            }
            if (keyed) {
              targetHost = keyed.alias || parsedCmd.suggestedAlias;
            } else if (needSaveConfig) {
              const saved = await env.request('ssh.saveConfigHost', {
                alias: parsedCmd.suggestedAlias,
                host: parsedCmd.host,
                user: parsedCmd.user,
                port: parsedCmd.port || 22,
                identityFile: parsedCmd.identityFile || '',
                proxyJump: parsedCmd.proxyJump || '',
                forwardAgent: Boolean(parsedCmd.forwardAgent)
              }, 10000);
              targetHost = saved?.alias || parsedCmd.suggestedAlias;
            } else {
              targetHost = `${parsedCmd.user ? `${parsedCmd.user}@` : ''}${parsedCmd.host}`;
            }
          }
          onClose();
          await handleSwitch(targetHost);
        } catch (err) {
          setErrMsg(err?.message || uiText('连接失败', 'Connection failed'));
          setSubmitting(false);
        }
      };

      const top = Math.min((win?.innerHeight || 800) - 290, (anchorRect?.bottom || 34) + 6);
      const left = Math.min(Math.max(12, anchorRect?.left || 220), Math.max(12, (win?.innerWidth || 1280) - 356));

      return h(R.Fragment, null,
        h('div', { className: 'agy-ssh-popover-mask', onClick: onClose }),
        h('div', {
          className: 'agy-ssh-popover',
          'data-testid': 'agy-ssh-tab-popover',
          style: { top: `${top}px`, left: `${left}px` },
          onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
        },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
            h('span', { style: { fontWeight: 600, fontSize: 13 } }, uiText('连接 SSH 服务器', 'Connect to an SSH server')),
            h('button', {
              type: 'button',
              className: 'agy-ssh-link-btn',
              'data-testid': 'agy-ssh-add-server',
              onClick: () => { onClose(); addDialogOpen = true; emit(); }
            }, uiText('+ 新增服务器', '+ New server'))
          ),
          h('form', {
            style: { display: 'flex', gap: 6 },
            onSubmit: ev => { ev.preventDefault(); void submitConnect(); }
          },
            h('input', {
              autoFocus: true,
              className: 'agy-ssh-pop-input',
              value: rawInput,
              onChange: ev => { setRawInput(ev.target.value); setErrMsg(''); },
              placeholder: uiText('输入别名 / user@host，或粘贴 ssh -p ... 命令', 'Alias, user@host, or paste ssh -p ...')
            }),
            h('button', {
              type: 'submit',
              className: 'agy-ssh-pop-btn',
              disabled: !rawInput.trim() || submitting
            }, submitting ? uiText('连接中', '...') : uiText('连接', 'Open'))
          ),
          parsedCmd?.valid && h('div', {
            style: { fontSize: 11.5, color: 'var(--success, #16a34a)' }
          }, uiText(
            `已解析 ${parsedCmd.user ? `${parsedCmd.user}@` : ''}${parsedCmd.host}${parsedCmd.port ? `:${parsedCmd.port}` : ''}${pastedPassword(rawInput.trim(), parsedCmd) ? '（将用末尾密码配置免密登录，密码不保存）' : ''}`,
            `Parsed ${parsedCmd.user ? `${parsedCmd.user}@` : ''}${parsedCmd.host}${parsedCmd.port ? `:${parsedCmd.port}` : ''}`
          )),
          errMsg && h('div', { style: { fontSize: 11.5, color: 'var(--error, #ef4444)' } }, errMsg),
          filteredHosts.length > 0 && h('div', { className: 'agy-ssh-section' }, uiText('已保存的服务器', 'Saved servers')),
          filteredHosts.length > 0 && h('div', { className: 'agy-ssh-host-list' },
            filteredHosts.map(item => h('button', {
              key: item.host,
              type: 'button',
              className: 'agy-ssh-host-row',
              onClick: () => { onClose(); void handleSwitch(item.host, item.configFile || ''); }
            },
              h('span', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, overflow: 'hidden' } },
                h('span', {
                  className: 'agy-ssh-tab-dot',
                  'data-state': item.open ? 'open' : failedHost === item.host ? 'failed' : 'closed'
                }),
                item.colab && colabMark(13),
                h('span', { style: { fontWeight: 500, flexShrink: 0, maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: item.host }, item.host),
                item.detail && h('span', { style: { minWidth: 0, color: 'var(--muted-foreground)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: item.detail }, item.detail)
              ),
              h('span', { className: 'agy-ssh-chip', 'data-open': item.open ? '' : undefined },
                item.open ? uiText('已打开', 'Open')
                  : item.colab ? (item.colab.running ? uiText('运行中', 'Running') : uiText('未开机', 'Stopped'))
                    : item.wsl ? (item.wsl.running ? uiText('WSL 运行中', 'WSL Running') : 'WSL')
                      : (item.source === 'recent' ? uiText('最近', 'Recent') : uiText('配置文件', 'Config'))
              )
            ))
          ),
          filteredHosts.length === 0 && !parsedCmd && h('div', {
            style: { padding: '6px 4px', fontSize: 11.5, color: 'var(--muted-foreground)' }
          }, uiText('未找到 ~/.ssh/config 主机，可直接输入或粘贴 ssh 命令连接。', 'No ~/.ssh/config hosts found. Paste an ssh command above.'))
        )
      );
    }

    // The add-server form. A password is used once to install Max's key and is never stored; the remote side is always Antigravity's own service.
    function AddServerDialog({ onClose }) {
      const uiText = env.uiText;
      const [kind, setKind] = R.useState('ssh'); // 'ssh' | 'colab'
      const [form, setForm] = R.useState({ host: '', port: '22', user: 'root', name: '', auth: 'password', password: '', keyPath: '', jump: '' });
      const [busy, setBusy] = R.useState(''); // '' | 'save' | 'connect'
      const [errMsg, setErrMsg] = R.useState('');
      const set = patch => { setForm(prev => ({ ...prev, ...patch })); setErrMsg(''); };

      const knownHosts = R.useMemo(() => {
        const known = new Map(data.availableHosts.map(item => [item.host, item]));
        for (const item of data.tabs) if (!known.has(item.host)) known.set(item.host, item);
        return [...known.values()];
      }, [data]);

      const kindSeg = env.isMac && !(data.currentHost || currentSshHostFromWindow()) && h('div', { className: 'agy-ssh-seg', role: 'radiogroup', 'aria-label': uiText('服务器类型', 'Server type') },
        [['ssh', uiText('普通 SSH 服务器', 'SSH server')], ['colab', 'Google Colab']].map(([value, label]) => h('button', {
          key: value,
          type: 'button',
          role: 'radio',
          'aria-checked': String(kind === value),
          'data-testid': `agy-ssh-add-kind-${value}`,
          disabled: Boolean(busy),
          onClick: () => setKind(value)
        }, label)));
      if (kind === 'colab') return h(ColabDialog, { onClose, kindSeg, knownHosts });

      // Pasting "user@host:port" or a whole ssh command into the host field fills the other fields.
      const onHostPaste = ev => {
        const text = String(ev.clipboardData?.getData('text/plain') || '').trim();
        const command = typeof parseSshCommand === 'function' ? parseSshCommand(text) : null;
        if (command?.valid) {
          ev.preventDefault();
          const password = pastedPassword(text, command);
          set({
            host: command.host,
            ...(command.user ? { user: command.user } : {}),
            ...(command.port ? { port: String(command.port) } : {}),
            ...(command.identityFile ? { auth: 'key', keyPath: command.identityFile } : {}),
            ...(command.proxyJump ? { jump: command.proxyJump } : {}),
            ...(password ? { auth: 'password', password } : {})
          });
          return;
        }
        const m = text.match(/^(?:([A-Za-z0-9_][\w.-]*)@)?([A-Za-z0-9][A-Za-z0-9.-]*)(?::(\d{1,5}))?$/);
        if (!m || (!m[1] && !m[3])) return;
        ev.preventDefault();
        set({ host: m[2], ...(m[1] ? { user: m[1] } : {}), ...(m[3] ? { port: m[3] } : {}) });
      };

      const submit = async connect => {
        if (busy) return;
        const host = form.host.trim();
        const user = form.user.trim();
        const port = Number(form.port);
        const fail = (zh, en) => setErrMsg(uiText(zh, en));
        if (!host) return fail('请填写主机', 'Enter a host');
        if (!Number.isInteger(port) || port < 1 || port > 65535) return fail('端口要在 1 到 65535 之间', 'The port must be between 1 and 65535');
        const suggested = typeof parseSshCommand === 'function' ? parseSshCommand(`ssh -p ${port} ${user ? `${user}@` : ''}${host}`) : null;
        const alias = form.name.trim() || suggested?.suggestedAlias || '';
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(alias)) return fail('名称只能用字母、数字、点、横线和下划线', 'Use letters, digits, dots, hyphens and underscores in the name');
        if (knownHosts.some(item => item.host === alias)) return fail(`已有名为 ${alias} 的服务器，请换一个名称`, `A server named ${alias} already exists; choose another name`);
        if (form.auth === 'password' && !form.password) return fail('请填写密码，或把登录方式改成私钥或自动', 'Enter the password, or switch to key or automatic login');
        if (form.auth === 'key' && !form.keyPath.trim()) return fail('请填写私钥文件的路径', 'Enter the path of the private key file');

        setBusy(connect ? 'connect' : 'save');
        setErrMsg('');
        try {
          const entry = { alias, host, user, port, proxyJump: form.jump, source: 'form' };
          if (form.auth === 'password') {
            const hostKeyFingerprint = await confirmHostKey(entry);
            await env.request('ssh.installKey', { ...entry, password: form.password, hostKeyFingerprint }, 60000);
          }
          else await env.request('ssh.saveConfigHost', { ...entry, identityFile: form.auth === 'key' ? form.keyPath.trim() : '' }, 10000);
          await refreshData();
          onClose();
          if (connect) void handleSwitch(alias);
          else env.notify?.({
            title: uiText(`已保存服务器 ${alias}`, `Saved server ${alias}`),
            message: uiText('在「+ SSH」的列表里点一下就能连接', 'Pick it from the + SSH list to connect')
          });
        } catch (err) {
          setErrMsg(err?.message || uiText('保存失败', 'Could not save the server'));
          setBusy('');
        }
      };

      const field = (id, label, control, { wide = false, hint = '' } = {}) => h('div', { className: 'agy-ssh-field', 'data-wide': wide ? '' : undefined },
        h('label', { htmlFor: id }, label),
        control,
        hint && h('span', { className: 'agy-ssh-hint' }, hint)
      );
      const input = (id, key, props = {}) => h('input', {
        id,
        className: 'agy-ssh-pop-input',
        value: form[key],
        autoComplete: 'off',
        spellCheck: false,
        onChange: ev => set({ [key]: ev.target.value }),
        ...props
      });
      const authModes = [
        ['password', uiText('密码', 'Password')],
        ['key', uiText('私钥', 'Private key')],
        ['auto', uiText('自动', 'Automatic')]
      ];

      return h('div', {
        className: 'agy-ssh-dialog-mask',
        'data-testid': 'agy-ssh-add-dialog',
        onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) onClose(); },
        onKeyDown: ev => { if (ev.key === 'Escape' && !busy) onClose(); }
      },
        h('form', {
          className: 'agy-ssh-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'agy-ssh-add-title',
          onSubmit: ev => { ev.preventDefault(); void submit(true); }
        },
          h('div', { className: 'agy-ssh-dialog-head' },
            h('div', null,
              h('h2', { id: 'agy-ssh-add-title', className: 'agy-ssh-dialog-title' }, uiText('新增 SSH 服务器', 'Add an SSH server')),
              h('p', { className: 'agy-ssh-dialog-sub' }, uiText(
                '保存后会出现在「+ SSH」的服务器列表里，点一下就能连接。远端使用 Antigravity 原生服务。',
                'Saved servers appear in the + SSH list. The server runs the native Antigravity service.'
              ))
            ),
            h('button', { type: 'button', className: 'agy-ssh-link-btn', style: { color: 'var(--muted-foreground)', fontSize: 16, lineHeight: 1 }, 'aria-label': uiText('关闭', 'Close'), disabled: Boolean(busy), onClick: onClose }, '×')
          ),
          h('div', { className: 'agy-ssh-dialog-body' },
            h('div', { className: 'agy-ssh-field', 'data-wide': '' }, kindSeg),
            h('div', { className: 'agy-ssh-host-port' },
              field('agy-ssh-add-host', uiText('主机', 'Host'), input('agy-ssh-add-host', 'host', {
                autoFocus: true,
                placeholder: uiText('域名或 IP，粘贴 user@host:port 会自动拆开', 'Domain or IP; paste user@host:port to split it'),
                onPaste: onHostPaste
              })),
              field('agy-ssh-add-port', uiText('端口', 'Port'), input('agy-ssh-add-port', 'port', { inputMode: 'numeric' }))
            ),
            field('agy-ssh-add-user', uiText('用户名', 'User'), input('agy-ssh-add-user', 'user')),
            field('agy-ssh-add-name', uiText('名称（可选）', 'Name (optional)'), input('agy-ssh-add-name', 'name', { placeholder: uiText('如 prod-gpu', 'e.g. prod-gpu') })),
            h('div', { className: 'agy-ssh-field', 'data-wide': '' },
              h('div', { className: 'agy-ssh-field-row' },
                h('span', { className: 'agy-ssh-field-label', id: 'agy-ssh-add-auth-label' }, uiText('登录方式', 'Sign-in method')),
                h('div', { className: 'agy-ssh-seg', role: 'radiogroup', 'aria-labelledby': 'agy-ssh-add-auth-label' },
                  authModes.map(([mode, label]) => h('button', {
                    key: mode,
                    type: 'button',
                    role: 'radio',
                    'aria-checked': String(form.auth === mode),
                    'data-testid': `agy-ssh-add-auth-${mode}`,
                    onClick: () => set({ auth: mode })
                  }, label))
                )
              ),
              form.auth === 'password' && input('agy-ssh-add-password', 'password', {
                type: 'password',
                'aria-label': uiText('密码', 'Password'),
                placeholder: uiText('密码', 'Password')
              }),
              form.auth === 'key' && input('agy-ssh-add-key', 'keyPath', {
                'aria-label': uiText('私钥文件路径', 'Private key path'),
                placeholder: '~/.ssh/id_ed25519'
              }),
              h('span', { className: 'agy-ssh-hint' }, form.auth === 'password'
                ? uiText('只用一次，用来把公钥装到服务器上，之后免密登录。密码不会保存。', 'Used once to install a public key on the server for password-free login. It is never stored.')
                : form.auth === 'key'
                  ? uiText('填本机上私钥文件的路径。', 'The path of the private key file on this computer.')
                  : uiText('使用 ssh-agent 或 ~/.ssh 里的默认密钥。', 'Uses ssh-agent or the default keys in ~/.ssh.'))
            ),
            field('agy-ssh-add-jump', uiText('跳板机（可选）', 'Jump host (optional)'), h('select', {
              id: 'agy-ssh-add-jump',
              className: 'agy-ssh-pop-input',
              value: form.jump,
              onChange: ev => set({ jump: ev.target.value })
            },
              h('option', { value: '' }, uiText('不使用，直接连接', 'None, connect directly')),
              // A pasted command may name a jump host that is not in the list.
              form.jump && !knownHosts.some(item => item.host === form.jump) && h('option', { value: form.jump }, form.jump),
              knownHosts.map(item => h('option', { key: item.host, value: item.host }, item.detail ? `${item.host} (${item.detail})` : item.host))
            ), { wide: true }),
            errMsg && h('div', { className: 'agy-ssh-field', 'data-wide': '', role: 'alert', style: { color: 'var(--error, #ef4444)' } }, errMsg)
          ),
          h('div', { className: 'agy-ssh-dialog-foot' },
            h('button', { type: 'button', className: 'agy-ssh-btn-ghost', disabled: Boolean(busy), onClick: onClose }, uiText('取消', 'Cancel')),
            h('button', { type: 'button', className: 'agy-ssh-btn-ghost', 'data-testid': 'agy-ssh-add-save', disabled: Boolean(busy), onClick: () => void submit(false) },
              busy === 'save' ? uiText('保存中…', 'Saving…') : uiText('保存', 'Save')),
            h('button', { type: 'submit', className: 'agy-ssh-pop-btn', 'data-testid': 'agy-ssh-add-connect', disabled: Boolean(busy) },
              busy === 'connect' ? uiText('保存中…', 'Saving…') : uiText('保存并连接', 'Save and connect'))
          )
        )
      );
    }

    const formatCu = value => Math.max(0, Math.round(Number(value) || 0)).toLocaleString();
    const formatDuration = ms => {
      const minutes = Math.max(0, Math.floor(Number(ms) / 60000));
      const hours = Math.floor(minutes / 60);
      return env.uiText(hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分钟`, hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`);
    };

    // The "Google Colab" kind of the add-server dialog: sign in, pick a GPU and a Drive folder.
    function ColabDialog({ onClose, kindSeg, knownHosts }) {
      const uiText = env.uiText;
      const [status, setStatus] = R.useState(null); // null while checking
      const [loginUrl, setLoginUrl] = R.useState('');
      const [code, setCode] = R.useState('');
      const [gpu, setGpu] = R.useState('A100');
      const [highMem, setHighMem] = R.useState(false);
      const [driveFolder, setDriveFolder] = R.useState('');
      const [rcloneRemote, setRcloneRemote] = R.useState(undefined);
      const [keepSignIn, setKeepSignIn] = R.useState(undefined);
      const [installRequirements, setInstallRequirements] = R.useState(undefined);
      const [autoStop, setAutoStop] = R.useState(false);
      const [name, setName] = R.useState('');
      const [busy, setBusy] = R.useState(''); // '' | 'check' | 'install' | 'login' | 'code' | 'save' | 'connect'
      const [errMsg, setErrMsg] = R.useState('');
      const alias = name.trim() || `colab-${gpu.toLowerCase()}`;
      const signedIn = Boolean(status?.signedIn);
      // The folder is fixed once the host exists: changing it moves nothing, it just points elsewhere.
      const existing = knownHosts.find(item => item.host === alias && item.colab);
      R.useEffect(() => {
        if (existing?.colab.driveFolder) setDriveFolder(existing.colab.driveFolder);
        setRcloneRemote(existing?.colab.rcloneRemote);
        setKeepSignIn(existing?.colab.keepSignIn);
        setInstallRequirements(existing?.colab.installRequirements);
        setAutoStop(existing?.colab.autoStop === true);
      }, [existing?.host]);

      const run = async (step, work) => {
        setBusy(step);
        setErrMsg('');
        try { await work(); } catch (err) { setErrMsg(err?.message || String(err)); } finally { setBusy(''); }
      };
      const check = () => run('check', async () => {
        try { setStatus(await env.request('colab.status', {}, 40000)); }
        catch (err) { setStatus({ supported: true, installed: true, signedIn: false }); throw err; }
      });
      R.useEffect(() => { void check(); }, []);
      const install = () => run('install', async () => {
        const res = await env.request('colab.installCli', {}, 600000);
        if (res?.needsUv) return;
        setStatus(res);
      });
      const startLogin = () => run('login', async () => {
        const res = await env.request('colab.loginStart', {}, 45000);
        if (!res?.url) return setStatus(res);
        setLoginUrl(res.url);
        openExternal(res.url);
      });
      const finishLogin = () => run('code', async () => {
        setStatus(await env.request('colab.loginFinish', { code }, 60000));
        setLoginUrl('');
        setCode('');
      });
      const submit = async connect => {
        if (busy || !signedIn) return;
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/.test(alias)) return setErrMsg(uiText('名称只能用字母、数字、点、横线和下划线', 'Use letters, digits, dots, hyphens and underscores in the name'));
        // Saving a Colab server under its own name again just changes its settings.
        if (knownHosts.some(item => item.host === alias && !item.colab)) return setErrMsg(uiText(`已有名为 ${alias} 的服务器，请换一个名称`, `A server named ${alias} already exists; choose another name`));
        setBusy(connect ? 'connect' : 'save');
        setErrMsg('');
        try {
          const saved = await env.request('colab.save', { alias, gpu, highMem, driveFolder, rcloneRemote, keepSignIn, installRequirements, autoStop }, 30000);
          await refreshData();
          onClose();
          if (connect) void handleSwitch(saved.alias, saved.configFile, gpu);
          else env.notify?.({
            title: uiText(`已保存 Colab 服务器 ${saved.alias}`, `Saved Colab server ${saved.alias}`),
            message: uiText('在「+ SSH」的列表里点一下就会开机并连接', 'Pick it from the + SSH list to start and connect')
          });
        } catch (err) {
          setErrMsg(err?.message || uiText('保存失败', 'Could not save the server'));
          setBusy('');
        }
      };

      const warn = (text, action) => h('div', { className: 'agy-ssh-warn', role: 'status' }, h('span', null, `⚠ ${text}`), action);
      const smallBtn = (label, onClick, testid) => h('button', { type: 'button', className: 'agy-ssh-btn-ghost', 'data-testid': testid, disabled: Boolean(busy), onClick }, label);
      let account;
      if (!status) account = h('span', { className: 'agy-ssh-hint' }, uiText('正在检查 Colab 登录状态…', 'Checking the Colab sign-in…'));
      else if (status.supported === false) account = warn(uiText('Colab 连接暂不支持 Windows。', 'Colab connections do not support Windows yet.'));
      else if (!status.installed) {
        account = h(R.Fragment, null,
          warn(uiText('没有找到 Colab 命令行工具。', 'The Colab command-line tool is missing.'),
            status.uv
              ? smallBtn(busy === 'install' ? uiText('安装中…', 'Installing…') : uiText('一键安装', 'Install'),
                () => void install(), 'agy-colab-install')
              : smallBtn(busy === 'check' ? uiText('检查中…', 'Checking…') : uiText('装好了，重新检查', 'Check again'), () => void check())),
          status.uv
            ? h('span', { className: 'agy-ssh-hint' }, uiText('会用它装好 Colab 命令行工具，需要一两分钟。', 'It installs the Colab command-line tool; this takes a minute or two.'))
            : h('code', { className: 'agy-ssh-code' }, 'uv tool install google-colab-cli'));
      } else if (signedIn) {
        account = h('div', { className: 'agy-ssh-acct', 'data-testid': 'agy-colab-account' },
          colabMark(22),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('b', null, uiText('已登录 Colab', 'Signed in to Colab')),
            h('div', { className: 'agy-ssh-hint', style: { marginTop: 3 } }, uiText(
              `剩 ${formatCu(status.balance)} CU，当前消耗 ${Number(status.ratePerHour || 0).toFixed(2)} CU/小时`,
              `${formatCu(status.balance)} compute units left, using ${Number(status.ratePerHour || 0).toFixed(2)}/h`
            ))),
          smallBtn(busy === 'check' ? uiText('刷新中…', 'Refreshing…') : uiText('刷新', 'Refresh'), () => void check()));
      } else if (loginUrl) {
        account = h(R.Fragment, null,
          h('span', { className: 'agy-ssh-hint' }, uiText(
            '浏览器里选好账号并同意授权后，页面会显示一串授权码，复制粘贴到这里：',
            'After you approve in the browser, Google shows an authorization code. Paste it here:'
          )),
          h('div', { style: { display: 'flex', gap: 6 } },
            h('input', {
              className: 'agy-ssh-pop-input',
              autoFocus: true,
              value: code,
              spellCheck: false,
              autoComplete: 'off',
              'aria-label': uiText('授权码', 'Authorization code'),
              'data-testid': 'agy-colab-code',
              placeholder: '4/0A…',
              onChange: ev => { setCode(ev.target.value); setErrMsg(''); },
              onKeyDown: ev => { if (ev.key === 'Enter') { ev.preventDefault(); if (code.trim()) void finishLogin(); } }
            }),
            h('button', { type: 'button', className: 'agy-ssh-pop-btn', disabled: Boolean(busy) || !code.trim(), onClick: () => void finishLogin() },
              busy === 'code' ? uiText('验证中…', 'Checking…') : uiText('完成登录', 'Sign in'))),
          h('div', { style: { display: 'flex', gap: 4 } },
            h('button', { type: 'button', className: 'agy-ssh-link-btn', onClick: () => openExternal(loginUrl) }, uiText('重新打开授权页', 'Open the page again')),
            h('button', {
              type: 'button',
              className: 'agy-ssh-link-btn',
              onClick: () => void Promise.resolve(globalThis.navigator?.clipboard?.writeText?.(loginUrl))
                .then(() => env.notify?.({ title: uiText('已复制授权链接', 'Link copied'), message: uiText('可以粘贴到想用的浏览器里打开', 'Paste it into the browser you want') }))
                .catch(() => {})
            }, uiText('复制链接（换个浏览器打开）', 'Copy link'))));
      } else {
        account = warn(uiText('需要登录 Google 账号才能使用 Colab。', 'Sign in with Google to use Colab.'),
          h('button', { type: 'button', className: 'agy-ssh-pop-btn', 'data-testid': 'agy-colab-login', disabled: Boolean(busy), onClick: () => void startLogin() },
            busy === 'login' ? uiText('打开中…', 'Opening…') : uiText('用 Google 登录', 'Sign in with Google')));
      }

      const gpus = [
        ['T4', uiText('16 GB，入门调试', '16 GB, trying things'), 1],
        ['L4', uiText('24 GB，小模型', '24 GB, small models'), 2],
        ['A100', uiText('40 GB，正式训练', '40 GB, real training'), 3],
        ['H100', uiText('80 GB，最快', '80 GB, fastest'), 4]
      ];
      const step = (num, title, body, { done = false, off = false } = {}) => h('div', { className: 'agy-ssh-step', 'data-off': off ? '' : undefined },
        h('span', { className: 'agy-ssh-step-num', 'data-done': done ? '' : undefined, 'aria-hidden': true }, done ? '✓' : String(num)),
        h('div', { className: 'agy-ssh-step-body' }, h('span', { className: 'agy-ssh-field-label' }, title), body));
      const option = (checked, onChange, label, hint, testid) => h('label', { className: 'agy-ssh-check' },
        h('input', { type: 'checkbox', checked, 'data-testid': testid, onChange: ev => onChange(ev.target.checked) }),
        h('span', null, label), h('span', { className: 'agy-ssh-hint' }, hint));

      return h('div', {
        className: 'agy-ssh-dialog-mask',
        'data-testid': 'agy-ssh-add-dialog',
        onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) onClose(); },
        onKeyDown: ev => { if (ev.key === 'Escape' && !busy) onClose(); }
      },
        h('form', {
          className: 'agy-ssh-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'agy-ssh-add-title',
          'data-testid': 'agy-colab-dialog',
          onSubmit: ev => { ev.preventDefault(); void submit(true); }
        },
          h('div', { className: 'agy-ssh-dialog-head' },
            h('div', null,
              h('h2', { id: 'agy-ssh-add-title', className: 'agy-ssh-dialog-title' }, uiText('新增服务器', 'Add an SSH server')),
              h('p', { className: 'agy-ssh-dialog-sub' }, uiText(
                '保存后会出现在「+ SSH」的服务器列表里，点一下就会开一台 Colab 机器并连上。',
                'Saved servers appear in the + SSH list; picking one starts a Colab runtime and connects.'
              ))
            ),
            h('button', { type: 'button', className: 'agy-ssh-link-btn', style: { color: 'var(--muted-foreground)', fontSize: 16, lineHeight: 1 }, 'aria-label': uiText('关闭', 'Close'), disabled: Boolean(busy), onClick: onClose }, '×')
          ),
          h('div', { style: { padding: '8px 18px 0' } }, kindSeg),
          h('div', { className: 'agy-ssh-steps' },
            step(1, uiText('登录 Google 账号', 'Sign in with Google'), account, { done: signedIn }),
            step(2, uiText('选一种 GPU', 'Pick a GPU'), h('div', { className: 'agy-ssh-gpus', role: 'radiogroup', 'aria-label': uiText('GPU 类型', 'GPU type') },
              gpus.map(([id, detail, cost]) => h('button', {
                key: id,
                type: 'button',
                role: 'radio',
                className: 'agy-ssh-gpu',
                'aria-checked': String(gpu === id),
                'data-testid': `agy-colab-gpu-${id}`,
                onClick: () => setGpu(id)
              },
                h('b', null, id),
                h('span', null, detail),
                h('span', { style: { color: '#e8710a', letterSpacing: 1 } }, `${uiText('耗额度', 'Cost')} ${'●'.repeat(cost)}${'○'.repeat(4 - cost)}`)
              ))), { off: !signedIn }),
            step(3, uiText('选项', 'Options'), h(R.Fragment, null,
              option(highMem, setHighMem, uiText('大内存机器', 'High-RAM machine'), uiText('机器内存更大，数据集很大时再开', 'More system memory, for large datasets'), 'agy-colab-highmem'),
              h('div', { className: 'agy-ssh-field', style: { marginTop: 4 } },
                h('label', { htmlFor: 'agy-colab-drive' }, uiText('Drive 文件夹', 'Drive folder')),
                h('input', {
                  id: 'agy-colab-drive',
                  className: 'agy-ssh-pop-input',
                  style: { maxWidth: 300 },
                  value: driveFolder,
                  spellCheck: false,
                  autoComplete: 'off',
                  placeholder: `agy-max/${alias}`,
                  'data-testid': 'agy-colab-drive',
                  onChange: ev => { setDriveFolder(ev.target.value); setErrMsg(''); }
                }),
                h('span', { className: 'agy-ssh-hint' }, uiText(
                  '连接后打开 ~/workspace 即可访问。代码、数据和结果保存在 Drive，Python 环境在新机器上重建。',
                  'Open ~/workspace after connecting. Code, data and results stay on Drive; Python is rebuilt on each new runtime.'
                ))),
              h('details', null,
                h('summary', null, uiText('高级选项', 'Advanced options')),
                h('div', { className: 'agy-ssh-field' },
                  h('label', { htmlFor: 'agy-colab-rclone' }, uiText('本机 rclone remote（可选）', 'Local rclone remote (optional)')),
                  h('input', { id: 'agy-colab-rclone', className: 'agy-ssh-pop-input', value: rcloneRemote || '', onChange: ev => setRcloneRemote(ev.target.value), autoComplete: 'off' }),
                  h('span', { className: 'agy-ssh-hint' }, uiText('留空使用官方挂载。此选项需要运行时支持通用 FUSE；运行时上的程序可以访问你授权的 remote。', 'Leave blank for the official mount. This option needs FUSE support; programs on the runtime can access the remote you authorize.'))),
                option(keepSignIn === true, setKeepSignIn, uiText('记住远端 Antigravity 登录', 'Remember remote Antigravity sign-in'),
                  uiText('正常关机时存到这台 Mac 的钥匙串，不放进 Drive。', 'Saves to this Mac’s Keychain on orderly shutdown, never to Drive.'), 'agy-colab-keep-signin'),
                option(installRequirements === true, setInstallRequirements, uiText('启动时安装 requirements.txt', 'Install requirements.txt at startup'),
                  uiText('只对可信项目启用。安装到临时盘，终端自动使用该环境。', 'For trusted projects. Installs on the temporary disk; terminals use this environment automatically.'), 'agy-colab-install-requirements'),
                option(autoStop, setAutoStop, uiText('空闲 30 分钟后自动释放', 'Release after 30 idle minutes'),
                  uiText('默认关闭，由你手动关机。开启后仅在无窗口、无后台任务时释放。', 'Off by default: shut down manually. When enabled, requires no open window or background work.'), 'agy-colab-auto-stop')),
              h('div', { className: 'agy-ssh-field', style: { marginTop: 4 } },
                h('label', { htmlFor: 'agy-colab-name' }, uiText('在列表里叫什么', 'Name in the list')),
                h('input', {
                  id: 'agy-colab-name',
                  className: 'agy-ssh-pop-input',
                  style: { maxWidth: 260 },
                  value: name,
                  spellCheck: false,
                  autoComplete: 'off',
                  placeholder: alias,
                  onChange: ev => { setName(ev.target.value); setErrMsg(''); }
                }))
            ), { off: !signedIn }),
            errMsg && h('div', { role: 'alert', style: { color: 'var(--error, #ef4444)', fontSize: 12 } }, errMsg)
          ),
          h('div', { className: 'agy-ssh-dialog-foot', style: { alignItems: 'center' } },
            h('span', { className: 'agy-ssh-hint', style: { flex: 1 } }, uiText(
              'Colab 机器是临时的：关机后本机磁盘会清空，能留下来的只有 Drive 上的东西。',
              'Colab runtimes are temporary: stopping wipes the local disk; only Drive survives.'
            )),
            h('button', { type: 'button', className: 'agy-ssh-btn-ghost', disabled: Boolean(busy), onClick: onClose }, uiText('取消', 'Cancel')),
            h('button', { type: 'button', className: 'agy-ssh-btn-ghost', 'data-testid': 'agy-colab-save', disabled: Boolean(busy) || !signedIn, onClick: () => void submit(false) },
              busy === 'save' ? uiText('保存中…', 'Saving…') : uiText('只保存', 'Save')),
            h('button', { type: 'submit', className: 'agy-ssh-pop-btn', 'data-testid': 'agy-colab-connect', disabled: Boolean(busy) || !signedIn },
              busy === 'connect' ? uiText('保存中…', 'Saving…') : uiText('开机并连接', 'Start and connect'))
          )
        )
      );
    }

    function TabContextMenu({ menu, onClose }) {
      const uiText = env.uiText;
      const tab = menu.tab;
      const left = Math.min(menu.x, Math.max(12, (win?.innerWidth || 1280) - 220));
      const top = Math.min(menu.y, Math.max(12, (win?.innerHeight || 800) - 160));
      return h(R.Fragment, null,
        h('div', { className: 'agy-ssh-popover-mask', onClick: onClose, onContextMenu: ev => { ev.preventDefault(); onClose(); } }),
        h('div', {
          className: 'agy-ssh-ctx-menu',
          'data-testid': 'agy-ssh-tab-context-menu',
          style: { left: `${left}px`, top: `${top}px` }
        },
          h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            onClick: () => void handleSwitch(tab.host, tab.configFile)
          }, h('span', null, uiText('切换至此服务器', 'Switch to server'))),
          h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            onClick: () => void handleTogglePin(tab)
          }, h('span', null, tab.pinned ? uiText('取消固定标签', 'Unpin tab') : uiText('固定到顶栏（关窗后保留入口）', 'Pin tab to bar'))),
          tab.colab && h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            'data-testid': 'agy-colab-menu-card',
            onClick: () => { card = { host: tab.host, kind: 'colab', rect: { left: menu.x, bottom: menu.y } }; onClose(); }
          }, uiText('Colab 机器详情与关机…', 'Colab runtime & stop…')),
          tab.open && h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            onClick: () => { card = { host: tab.host, kind: 'upgrade', rect: { left: menu.x, bottom: menu.y } }; onClose(); }
          }, (() => {
            const s = upgradePlan(tab).scope;
            if (s === 'max') return uiText('升级远端 Max…', 'Update remote Max…');
            if (s === 'server') return uiText('升级远端 Antigravity…', 'Upgrade remote Antigravity…');
            if (s === 'all') return uiText('升级远端服务与 Max…', 'Upgrade remote server & Max…');
            return uiText('检查远端版本…', 'Check remote versions…');
          })()),
          // A server window may only open the dialog for itself (it moves to the local window to do so).
          (!(data.currentHost || currentSshHostFromWindow()) || tab.host === (data.currentHost || currentSshHostFromWindow())) && h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            'data-testid': 'agy-ssh-ctx-skills',
            onClick: () => { onClose(); openSkillSync(tab.host); }
          }, uiText('同步本机 Skill…', 'Sync local skills…')),
          tab.open && tab.pinned && h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            onClick: () => void handleCloseTab(tab.host, 'window', true)
          }, h('span', null, uiText('仅关闭本地窗口（保留固定标签）', 'Close window, keep pinned tab'))),
          h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item',
            onClick: () => void handleCloseTab(tab.host, 'window', false)
          }, h('span', null, tab.open ? uiText('关闭标签与本地窗口（远端继续跑）', 'Close tab & local window') : uiText('从顶栏移除此标签', 'Remove tab'))),
          tab.open && h('button', {
            type: 'button',
            className: 'agy-ssh-ctx-item agy-ssh-ctx-danger',
            onClick: () => void handleCloseTab(tab.host, 'stopServer', false)
          }, h('span', null, uiText('停止远端服务 (Stop SSH Server)…', 'Stop SSH Server…')))
        )
      );
    }

    const svg = (d, size = 13, strokeWidth = 2.2) => h('svg', {
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true
    }, h('path', { d }));
    const ICON = {
      monitor: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4',
      plus: 'M12 5v14M5 12h14',
      up: 'M12 19V5M5 12l7-7 7 7',
      alert: 'M12 7v6M12 17h.01',
      servers: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
      pin: 'M12 17v5M9 10.8V4h6v6.8l2 2.2v2H7v-2z'
    };
    // Two interlocking rings, drawn only from circles so it needs no path data of its own.
    const colabMark = (size = 14) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', className: 'agy-ssh-colab-mark', 'aria-hidden': true },
      h('circle', { cx: 8.5, cy: 12, r: 5, fill: 'none', stroke: '#f9ab00', strokeWidth: 3 }),
      h('circle', { cx: 15.5, cy: 12, r: 5, fill: 'none', stroke: '#e8710a', strokeWidth: 3 }));

    function TopBarHost() {
      const [, force] = R.useState(0);
      R.useEffect(() => {
        const fn = () => force(n => n + 1);
        listeners.add(fn);
        return () => listeners.delete(fn);
      }, []);

      // Tick once a second while connecting or uploading skills so elapsed time shows the task is alive.
      const activeSkillJobs = [...skillSyncJobs.values()].filter(job => Date.now() - (job.startedAt || 0) < 900000);
      const connecting = Boolean(progress || activeSkillJobs.length);
      R.useEffect(() => {
        if (!connecting) return undefined;
        const timer = setInterval(() => force(n => n + 1), 1000);
        return () => clearInterval(timer);
      }, [connecting]);

      if (!enabled) return null;

      const uiText = env.uiText;
      // shortcut: a step whose end was never reported is dropped after 5 minutes; no known step takes that long.
      const shown = progress && Date.now() - progress.startedAt < 300000 ? progress : null;
      const [step, percent, zhStep, enStep] = shown ? PROGRESS_STAGES[shown.stage] : [];
      const seconds = shown ? Math.max(0, Math.round((Date.now() - shown.startedAt) / 1000)) : 0;
      // Step 4 runs after the window is open, also for windows restored at startup.
      const progressText = shown && uiText(
        `${step < 4 ? '正在连接' : '正在设置'} ${shown.host}：${zhStep}（${step}/4，${seconds} 秒）`,
        `${step < 4 ? 'Connecting to' : 'Setting up'} ${shown.host}: ${enStep} (${step}/4, ${seconds}s)`
      );
      const curHost = data.currentHost || currentSshHostFromWindow();
      const activeSkillJob = !shown ? (activeSkillJobs.find(job => job.host === curHost) || activeSkillJobs.at(-1) || null) : null;
      const skillProgress = activeSkillJob ? describeSkillSync(activeSkillJob, uiText) : null;
      const skillExtra = activeSkillJob && activeSkillJobs.length > 1 ? ` +${activeSkillJobs.length - 1}` : '';
      const barPercent = shown ? percent : (skillProgress ? skillProgress.percent : 0);
      const barText = shown ? progressText : (skillProgress ? `${skillProgress.stripText}${skillExtra}` : '');
      const isLocalActive = !curHost;
      const openCard = (ev, host, kind) => {
        ev.preventDefault();
        ev.stopPropagation();
        popoverOpen = false;
        contextMenu = null;
        card = { host, kind, rect: (ev.currentTarget.closest('.agy-ssh-tab-group') || ev.currentTarget).getBoundingClientRect() };
        emit();
      };

      return h(R.Fragment, null,
        h('div', {
          className: 'agy-ssh-strip',
          'data-testid': 'agy-ssh-server-tabbar',
          'data-mac': String(Boolean(env.isMac)),
          role: 'tablist',
          'aria-label': uiText('服务器窗口标签栏', 'SSH Server Tabs')
        },
          h('button', {
            type: 'button',
            role: 'tab',
            className: 'agy-ssh-tab',
            'data-testid': 'agy-ssh-tab-local',
            'data-active': String(isLocalActive),
            'aria-selected': String(isLocalActive),
            disabled: switchingHost !== null,
            title: uiText('切换到本机窗口', 'Switch to local window'),
            onClick: () => void handleSwitch('')
          },
            switchingHost === '' ? h('span', { className: 'agy-ssh-tab-spinner' }) : svg(ICON.monitor, 14, 2),
            h('span', null, uiText('本机', 'Local'))
          ),
          h('span', { className: 'agy-ssh-sep', 'aria-hidden': true }),
          h('div', { className: 'agy-ssh-tab-scroll', role: 'presentation' }, data.tabs.map(tab => {
            const active = curHost === tab.host;
            const busy = Boolean(tab.connecting || switchingHost === tab.host);
            const issue = tabIssue(tab);
            return h('div', { className: 'agy-ssh-tab-group', key: tab.host },
              h('button', {
                type: 'button',
                role: 'tab',
                className: 'agy-ssh-tab',
                'data-testid': 'agy-ssh-tab-item',
                'data-host': tab.host,
                'data-active': String(active),
                'aria-selected': String(active),
                disabled: switchingHost !== null && !active,
                title: tab.open
                  ? uiText(`${tab.host}（已连接，右键管理或点 × 仅关本地窗口）`, `${tab.host} (Connected; right-click for options)`)
                  : uiText(`${tab.host}（本地窗口已关，远端继续运行；点击重新连接）`, `${tab.host} (Window closed; click to reconnect)`),
                onClick: () => void handleSwitch(tab.host, tab.configFile),
                onAuxClick: ev => {
                  if (ev.button === 1) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    void handleCloseTab(tab.host, 'window', tab.pinned);
                  }
                },
                onContextMenu: ev => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  popoverOpen = false;
                  card = null;
                  contextMenu = { x: ev.clientX, y: ev.clientY, tab };
                  emit();
                }
              },
                busy
                  ? h('span', { className: 'agy-ssh-tab-spinner' })
                  : h('span', { className: 'agy-ssh-tab-dot', 'data-state': tab.open ? 'open' : failedHost === tab.host ? 'failed' : 'closed' }),
                tab.colab && colabMark(13),
                h('span', { className: 'agy-ssh-tab-name' }, tab.host),
                tab.pinned && h('span', { className: 'agy-ssh-tab-pin', title: uiText('已固定', 'Pinned') }, svg(ICON.pin, 11, 2))
              ),
              tab.colab && tab.open && data.colabUsage && h('button', {
                type: 'button',
                className: 'agy-ssh-badge',
                'data-kind': 'colab',
                'data-testid': 'agy-colab-tab-badge',
                title: uiText('Colab 剩余额度，点开看详情或关机', 'Colab compute units left; click for details or stop'),
                onClick: ev => openCard(ev, tab.host, 'colab')
              }, `${formatCu(data.colabUsage.balance)} CU`),
              issue && (() => {
                const plan = issue === 'upgrade' ? upgradePlan(tab) : null;
                const badgeText = issue === 'account'
                  ? uiText('账号不同', 'Account')
                  : plan.scope === 'max'
                    ? uiText('Max 可升级', 'Max update')
                    : plan.scope === 'server'
                      ? uiText('服务可升级', 'Server update')
                      : uiText('可升级', 'Update');
                const badgeTitle = issue === 'account'
                  ? uiText('远端登录的 Google 账号和本机不同', 'The server is signed in to another Google account')
                  : plan.scope === 'max'
                    ? uiText(`远端 Antigravity Max (${tab.maxVersion}) 比本机 (${plan.localMax}) 旧，可单独更新且不重启远端服务`, `Remote Antigravity Max (${tab.maxVersion}) is behind local (${plan.localMax}); update without restarting the server`)
                    : plan.scope === 'server'
                      ? uiText(`远端 Antigravity 服务 (${tab.serverVersion}) 比本机 (${appVersion}) 旧`, `Remote Antigravity service (${tab.serverVersion}) is behind local (${appVersion})`)
                      : uiText('远端的 Antigravity 服务和 Max 均比本机旧', 'Both remote Antigravity service and Max are behind local');
                return h('button', {
                  type: 'button',
                  className: 'agy-ssh-badge',
                  'data-kind': issue,
                  'data-scope': plan ? plan.scope : undefined,
                  'data-testid': 'agy-ssh-tab-badge',
                  title: badgeTitle,
                  onClick: ev => openCard(ev, tab.host, issue)
                },
                  svg(issue === 'account' ? ICON.alert : ICON.up, 10, 2.6),
                  badgeText
                );
              })(),
              tab.open && h('button', {
                type: 'button',
                className: 'agy-ssh-tab-close',
                'aria-label': uiText(`关闭 ${tab.host} 本地窗口`, `Close ${tab.host} window`),
                title: uiText('仅关闭本地窗口（远端对话照常继续跑）', 'Close local window (remote keeps running)'),
                onClick: ev => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  void handleCloseTab(tab.host, 'window', false);
                }
              }, '×')
            );
          })),
          h('button', {
            type: 'button',
            className: 'agy-ssh-tab agy-ssh-tab-add',
            'data-testid': 'agy-ssh-tab-add',
            title: uiText('连接新的 SSH 服务器', 'Connect to SSH host'),
            onClick: ev => {
              contextMenu = null;
              card = null;
              popoverAnchorRect = ev.currentTarget.getBoundingClientRect();
              popoverOpen = !popoverOpen;
              if (popoverOpen) void refreshData();
              emit();
            }
          }, svg(ICON.plus, 13, 2.4), uiText('SSH 服务器', 'SSH server')),
          // The manager's requests are refused from server windows, so the button lives in the local window only.
          isLocalActive && h('button', {
            type: 'button',
            className: 'agy-ssh-tab',
            'data-testid': 'agy-ssh-tab-manage',
            'aria-expanded': String(Boolean(managerRect)),
            title: uiText('服务器管理：在线状态、GPU、任务进度和清理', 'Servers: status, GPUs, tasks and clean-up'),
            onClick: ev => {
              popoverOpen = false;
              contextMenu = null;
              card = null;
              managerRect = managerRect ? null : ev.currentTarget.getBoundingClientRect();
              emit();
            }
          }, svg(ICON.servers, 13, 2.2), uiText('服务器管理', 'Servers')),
          shown && h('span', { className: 'agy-ssh-progress-label', 'data-testid': 'agy-ssh-progress-label', role: 'status' },
            h('span', { className: 'agy-ssh-tab-spinner' }), h('span', null, progressText)),
          !shown && activeSkillJob && h('button', {
            type: 'button',
            className: 'agy-ssh-progress-label',
            'data-testid': 'agy-ssh-skill-progress-label',
            title: uiText('点击查看 Skill 同步进度', 'Click to view skill sync progress'),
            onClick: () => openSkillSync(activeSkillJob.host)
          }, h('span', { className: 'agy-ssh-tab-spinner' }), h('span', null, barText))
        ),
        (shown || activeSkillJob) && h('div', {
          className: 'agy-ssh-progress',
          'data-testid': 'agy-ssh-progress',
          role: 'progressbar',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': barPercent,
          'aria-valuetext': barText
        }, h('div', { className: 'agy-ssh-progress-bar', style: { width: `${barPercent}%` } })),
        globalThis.ReactDOM.createPortal(h(R.Fragment, null,
          popoverOpen && h(AddHostPopover, {
            anchorRect: popoverAnchorRect,
            onClose: () => { popoverOpen = false; emit(); }
          }),
          addDialogOpen && h(AddServerDialog, { onClose: () => { addDialogOpen = false; emit(); } }),
          contextMenu && h(TabContextMenu, {
            menu: contextMenu,
            onClose: () => { contextMenu = null; emit(); }
          }),
          managerRect && h(R.Fragment, null,
            h('div', { className: 'agy-ssh-popover-mask', onClick: () => { managerRect = null; emit(); } }),
            h('div', {
              className: 'agy-ssh-popover agy-srv-panel',
              role: 'dialog',
              'aria-label': uiText('服务器管理', 'Servers'),
              'data-testid': 'agy-srv-panel',
              style: { top: `${STRIP_H + 6}px`, left: `${Math.min(Math.max(12, managerRect.left - 8), Math.max(12, (win?.innerWidth || 1280) - 576))}px` },
              onKeyDown: ev => { if (ev.key === 'Escape') { managerRect = null; emit(); } }
            },
              h('div', { className: 'agy-srv-panel-head' },
                h('strong', null, uiText('服务器管理', 'Servers')),
                h('button', { type: 'button', className: 'agy-ssh-link-btn', 'aria-label': uiText('关闭', 'Close'), style: { color: 'var(--muted-foreground)', fontSize: 16, lineHeight: 1 }, onClick: () => { managerRect = null; emit(); } }, '×')),
              h(ServerManager))),
          card && h(HostCard, { key: `${card.kind}:${card.host}`, info: card }),
          skillDialogHost && h(SkillSyncDialog, { key: skillDialogHost, host: skillDialogHost, onClose: () => { skillDialogHost = null; emit(); } }),
          skillPrompt && h(SkillPromptCard, { info: skillPrompt, onClose: () => { skillPrompt = null; emit(); } })
        ), doc.body)
      );
    }

    // Card behind a tab's badge (and the context menu's "Upgrade remote…").
    function HostCard({ info }) {
      const [working, setWorking] = R.useState(false);
      const [checkingVersion, setCheckingVersion] = R.useState(false);
      const [error, setError] = R.useState('');
      const [gpu, setGpu] = R.useState(info.gpu || 'T4');
      const { uiText } = env;
      const tab = data.tabs.find(item => item.host === info.host) || { host: info.host };
      const curHost = data.currentHost || currentSshHostFromWindow();
      // Server windows may only act on themselves (same rule the host enforces).
      const canAct = !curHost || curHost === info.host;
      const isAccount = info.kind === 'account';
      const close = () => { card = null; emit(); };
      const refreshRemoteVersion = async () => {
        if (!tab.open || !canAct) return;
        setCheckingVersion(true);
        setError('');
        try {
          await env.request('sshTabs.checkVersion', { host: info.host, force: true }, 15000);
          await refreshData();
        } catch (err) {
          setError(err?.message || String(err));
        } finally {
          setCheckingVersion(false);
        }
      };
      R.useEffect(() => {
        if (info.kind !== 'upgrade' || !tab.open || !canAct) return;
        let cancelled = false;
        setCheckingVersion(true);
        void env.request('sshTabs.checkVersion', { host: info.host, force: true }, 15000)
          .then(() => refreshData())
          .catch(() => {})
          .finally(() => { if (!cancelled) setCheckingVersion(false); });
        return () => { cancelled = true; };
      }, [info.kind, info.host, tab.open, canAct]);
      if (info.kind === 'boot') {
        const title = uiText(`启动 ${info.host}`, `Start ${info.host}`);
        return h(R.Fragment, null,
          h('div', { className: 'agy-ssh-popover-mask', onClick: close }),
          h('form', { className: 'agy-ssh-popover', role: 'dialog', 'aria-label': title,
            style: { top: `${(info.rect?.bottom || STRIP_H) + 8}px`, left: `${Math.min(Math.max(12, info.rect?.left || 12), Math.max(12, (win?.innerWidth || 1280) - 356))}px` },
            onSubmit: ev => { ev.preventDefault(); void handleSwitch(info.host, info.configFile, gpu); },
            onKeyDown: ev => { if (ev.key === 'Escape') close(); }
          },
            h('strong', null, title),
            h('select', { className: 'agy-ssh-pop-input', 'aria-label': 'GPU', autoFocus: true, value: gpu, onChange: ev => setGpu(ev.target.value) },
              ['T4', 'L4', 'A100', 'H100', 'G4'].map(id => h('option', { value: id, key: id }, id))),
            h('div', { className: 'agy-ssh-card-note' }, uiText('这次选择不改变默认 GPU，也不改变 Drive 工作目录。', 'This selection does not change your default GPU or Drive folder.')),
            h('button', { className: 'agy-ssh-pop-btn', type: 'submit' }, uiText('开机并连接', 'Start and connect'))
          )
        );
      }
      if (info.kind === 'error') {
        const [summary, ...detail] = String(info.message || '').split('\n');
        const title = info.title || (info.host
          ? uiText(`连不上 ${info.host}`, `Couldn't connect to ${info.host}`)
          : uiText('没能切换到本机窗口', 'Couldn\'t switch to the local window'));
        const top = (info.rect?.bottom || STRIP_H) + 8;
        const left = Math.min(Math.max(12, (info.rect?.left || 12) - 8), Math.max(12, (win?.innerWidth || 1280) - 356));
        return h(R.Fragment, null,
          h('div', { className: 'agy-ssh-popover-mask', onClick: close }),
          h('div', {
            className: 'agy-ssh-popover',
            role: 'alertdialog',
            'aria-label': title,
            'data-testid': 'agy-ssh-error-card',
            style: { top: `${top}px`, left: `${left}px`, borderColor: 'color-mix(in srgb, var(--error, #ef4444) 45%, var(--border))' },
            onKeyDown: event => { if (event.key === 'Escape') close(); }
          },
            h('strong', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--error, #ef4444)' } }, svg(ICON.alert, 14, 2.6), title),
            h('div', { style: { lineHeight: 1.5 } }, summary.replace(`连不上 ${info.host}：`, '')),
            detail.length > 0 && h('pre', { className: 'agy-ssh-card-detail' }, detail.join('\n')),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6 } },
              h('button', { type: 'button', className: 'agy-ssh-btn-ghost', onClick: close }, uiText('知道了', 'Dismiss')),
              h('button', {
                type: 'button',
                className: 'agy-ssh-pop-btn',
                autoFocus: true,
                onClick: () => {
                  close();
                  if (typeof info.onRetry === 'function') void info.onRetry();
                  else void handleSwitch(info.host, info.configFile || '', info.gpu);
                }
              }, uiText('重试', 'Retry'))
            )
          )
        );
      }
      if (info.kind === 'drive') {
        const top = (info.rect?.bottom || STRIP_H) + 8;
        const left = Math.min(Math.max(12, (info.rect?.left || 12) - 8), Math.max(12, (win?.innerWidth || 1280) - 356));
        return h(R.Fragment, null,
          h('div', { className: 'agy-ssh-popover-mask' }),
          h('div', {
            className: 'agy-ssh-popover',
            role: 'dialog',
            'aria-modal': true,
            'aria-label': uiText('连接 Google Drive', 'Connect Google Drive'),
            'data-testid': 'agy-colab-drive-card',
            style: { top: `${top}px`, left: `${left}px` },
            onKeyDown: event => { if (event.key === 'Escape') close(); }
          },
            h('strong', { style: { fontSize: 13 } }, uiText('这台 Colab 机器要接上你的 Google Drive', 'This Colab runtime needs your Google Drive')),
            h('div', { className: 'agy-ssh-card-note' }, uiText(
              '在浏览器选你登录 Colab 的账号，点「允许」，再回这里点「已允许，继续」。每次开新机器都要授权一次。点「稍后」不会关机，仍可能扣额度。',
              'The Google consent page is open in your browser: pick the account you signed in to Colab with, click Allow, then press "Allowed, continue" here. It always mounts that account\'s own Drive; Google asks once per runtime. The runtime keeps billing if you dismiss this card.'
            )),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6 } },
              h('button', { type: 'button', className: 'agy-ssh-tab', onClick: () => { if (info.url) openExternal(info.url); } }, uiText('再打开授权页', 'Open the page again')),
              // Dismissing authorization does not stop the paid runtime.
              h('button', { type: 'button', className: 'agy-ssh-tab', onClick: () => { if (progress?.host === info.host && progress.stage === 'mount') progress = null; close(); } }, uiText('稍后', 'Later')),
              h('button', { type: 'button', className: 'agy-ssh-pop-btn', autoFocus: true, onClick: () => void continueDriveMount(info.host) }, uiText('已允许，继续', 'Allowed, continue'))
            )
          )
        );
      }
      if (info.kind === 'wslSshd') {
        const distro = info.distro || info.host;
        const title = uiText(`为 ${distro} 安装 openssh-server`, `Install openssh-server in ${distro}`);
        const maxTop = Math.max(STRIP_H + 8, (win?.innerHeight || 720) - 260);
        const top = Math.min(Math.max(STRIP_H + 8, (info.rect?.bottom || STRIP_H) + 8), maxTop);
        const left = Math.min(Math.max(12, (info.rect?.left || 12) - 8), Math.max(12, (win?.innerWidth || 1280) - 380));
        return h(R.Fragment, null,
          h('div', { className: 'agy-ssh-popover-mask', onClick: close }),
          h('div', {
            className: 'agy-ssh-popover',
            role: 'dialog',
            'aria-modal': true,
            'aria-label': title,
            'data-testid': 'agy-wsl-sshd-card',
            style: { top: `${top}px`, left: `${left}px`, maxHeight: 'calc(100vh - 24px)', overflowY: 'auto' },
            onKeyDown: event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }
          },
            h('strong', { style: { fontSize: 13 } }, title),
            h('div', { className: 'agy-ssh-card-note' }, uiText(
              `Antigravity 通过 SSH 通道连接本机 WSL（按需拉起 sshd，不常驻后台、不开放端口）。确认后将以 root 在 ${distro} 内自动安装并继续：`,
              `Antigravity connects to local WSL over SSH (on-demand sshd over stdio; no background daemon or open port). Confirm to install as root inside ${distro} and continue:`
            )),
            info.installCommand && h('pre', { className: 'agy-ssh-card-detail' }, info.installCommand),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6 } },
              h('button', { type: 'button', className: 'agy-ssh-btn-ghost', onClick: close }, uiText('取消', 'Cancel')),
              h('button', {
                type: 'button',
                className: 'agy-ssh-pop-btn',
                autoFocus: true,
                disabled: switchingHost !== null,
                onClick: () => void installWslSshd(info)
              }, info.after === 'check' ? uiText('一键安装并检测', 'Install & check') : uiText('一键安装并连接', 'Install & connect'))
            )
          )
        );
      }
      const act = async (method, params, timeout) => {
        setError('');
        setWorking(true);
        try {
          const result = await env.request(method, params, timeout);
          if (!result?.ok) throw new Error(result?.error || uiText('操作未完成', 'The action did not finish'));
          close();
          return result;
        } catch (err) {
          setError(err?.message || String(err));
          return null;
        } finally {
          setWorking(false);
        }
      };
      const runtime = tab.colab || data.availableHosts.find(item => item.host === info.host)?.colab || {};
      const usage = data.colabUsage;
      const colabView = info.kind === 'colab' && {
        title: uiText(`Colab 机器 ${info.host}`, `Colab runtime ${info.host}`),
        rows: [
          ['GPU', runtime.activeGpu || runtime.gpu || '—'],
          [uiText('状态', 'State'), runtime.running ? uiText('运行中', 'Running') : uiText('未开机', 'Stopped')],
          [uiText('已运行', 'Uptime'), runtime.running && runtime.startedAt ? formatDuration(Date.now() - runtime.startedAt) : '—'],
          ['Drive', `/content/drive/MyDrive/${runtime.driveFolder || `agy-max/${info.host}`}`],
          [uiText('账号额度', 'Account units'), usage
            ? uiText(`剩 ${formatCu(usage.balance)} CU，合计 ${Number(usage.ratePerHour || 0).toFixed(1)} CU/小时`, `${formatCu(usage.balance)} left, ${Number(usage.ratePerHour || 0).toFixed(1)}/h total`)
            : '—']
        ],
        note: uiText('关窗口不会立即关机。能确认连续 30 分钟闲置时会自动释放；查不清就保持运行并可能继续扣额度。手动关机也会先确认 Drive 写完。',
          'Closing the window does not stop the runtime immediately. It releases after 30 confirmed idle minutes. If the check is inconclusive it keeps running and may still cost units. Manual stop also flushes Drive first.'),
        primary: !canAct
          ? [uiText('切换过去', 'Switch there'), () => { close(); void handleSwitch(info.host, tab.configFile); }]
          : runtime.running
            ? [working ? uiText('正在写完 Drive 并关机…', 'Flushing Drive and stopping…') : uiText('关机并释放', 'Stop and release'), () => void act('colab.stop', { host: info.host }, 360000), true]
            : [uiText('开机并连接', 'Start and connect'), () => { close(); void handleSwitch(info.host, tab.configFile); }],
        secondary: [uiText('关闭', 'Close'), close]
      };
      const plan = upgradePlan(tab);
      const runUpgrade = scope => {
        // No card while it runs: its mask would block the window for minutes. The strip shows the steps.
        close();
        void env.request('sshTabs.upgrade', { host: info.host, scope }, 480000)
          .then(result => {
            if (!result?.ok) throw new Error(result?.error || uiText('操作未完成', 'The action did not finish'));
            if (scope === 'max') {
              const ver = result.version || plan.localMax || '';
              env.notify?.({
                title: uiText(`已升级 ${info.host} 的 Antigravity Max`, `Updated Antigravity Max on ${info.host}`),
                message: ver
                  ? uiText(`Antigravity Max ${ver}（远端服务未重启，正在跑的任务不受影响）`, `Antigravity Max ${ver} (remote service kept running)`)
                  : uiText('远端 Antigravity Max 已同步完成', 'Remote Antigravity Max synced')
              });
              void refreshData();
            } else if (result.cancelled && scope === 'all') {
              env.notify?.({
                title: uiText(`已同步 ${info.host} 的 Antigravity Max`, `Synced Antigravity Max on ${info.host}`),
                message: uiText('已取消重启远端 Antigravity 服务，服务版本暂未变更', 'Skipped restarting the remote Antigravity service')
              });
              void refreshData();
            }
          })
          .catch(err => {
            const failTitle = scope === 'max'
              ? uiText('远端 Antigravity Max 升级未完成', 'Remote Antigravity Max update did not finish')
              : scope === 'server'
                ? uiText('远端 Antigravity 服务升级未完成', 'Remote Antigravity service upgrade did not finish')
                : uiText('远端升级未完成', 'Remote upgrade did not finish');
            env.notify?.({ title: failTitle, message: err?.message || String(err) });
            void refreshData();
          });
      };
      const serverRowText = !tab.serverVersion
        ? '—'
        : plan.serverNeeds
          ? `${tab.serverVersion} → ${appVersion || '—'}`
          : uiText(`${tab.serverVersion}（已一致）`, `${tab.serverVersion} (up to date)`);
      const maxRowText = !tab.maxVersion
        ? '—'
        : plan.maxNeeds
          ? `${tab.maxVersion}${plan.maxDisabled ? uiText('（未启用）', ' (disabled)') : ''} → ${plan.localMax || tab.maxVersion}`
          : uiText(`${tab.maxVersion}（已一致）`, `${tab.maxVersion} (up to date)`);
      const upgradeView = (() => {
        const rows = [[uiText('Antigravity 服务', 'Antigravity'), serverRowText], ['Antigravity Max', maxRowText]];
        if (plan.scope === 'max') {
          return {
            title: uiText(`${info.host} 的 Antigravity Max 可升级`, `Antigravity Max update on ${info.host}`),
            rows,
            note: uiText(
              '远端 Antigravity 服务版本已一致，只需更新 Antigravity Max 插件即可补齐本机新功能与规则。升级 Max 不会重启远端服务，也不会中断正在跑的任务。',
              'The remote Antigravity service is already up to date. Updating Antigravity Max syncs the latest features and rules without restarting the server or interrupting running tasks.'
            ),
            primary: !canAct
              ? [uiText('切换过去', 'Switch there'), () => { close(); void handleSwitch(info.host, tab.configFile); }]
              : [plan.localMax ? uiText(`升级 Max 到 ${plan.localMax}`, `Update Max to ${plan.localMax}`) : uiText('升级 Max', 'Update Max'), () => runUpgrade('max')],
            secondary: [uiText('稍后', 'Later'), close]
          };
        }
        if (plan.scope === 'server') {
          return {
            title: uiText(`${info.host} 的 Antigravity 服务可升级`, `Antigravity server update on ${info.host}`),
            rows,
            note: uiText(
              '远端 Antigravity Max 已是最新，旧版 Antigravity 服务可能认不全最新模型。升级会在系统弹窗确认重启远端服务；这台服务器上正在跑的任务会停止，完成后自动重新连上。',
              'Antigravity Max is already up to date. An older Antigravity service may miss new models. Upgrading asks to restart the remote service; running tasks stop and the window reconnects automatically.'
            ),
            primary: !canAct
              ? [uiText('切换过去', 'Switch there'), () => { close(); void handleSwitch(info.host, tab.configFile); }]
              : [appVersion ? uiText(`升级 Antigravity 到 ${appVersion}`, `Upgrade Antigravity to ${appVersion}`) : uiText('升级 Antigravity 服务', 'Upgrade Antigravity'), () => runUpgrade('server')],
            secondary: [uiText('稍后', 'Later'), close]
          };
        }
        if (plan.scope === 'all') {
          return {
            title: uiText(`${info.host} 的服务和 Max 均可升级`, `Server & Max updates on ${info.host}`),
            rows,
            note: uiText(
              '远端 Antigravity 服务和 Max 均低于本机版本。「全部升级」会先同步 Max，再在系统弹窗确认重启远端服务（正在跑的任务会停止，完成后自动重连）；不想中断任务可先点「仅升级 Max」。',
              'Both the remote Antigravity service and Max are behind local. "Upgrade all" updates Max first and then asks to restart the service (stopping running tasks). Pick "Update Max only" to keep tasks running.'
            ),
            primary: !canAct
              ? [uiText('切换过去', 'Switch there'), () => { close(); void handleSwitch(info.host, tab.configFile); }]
              : [uiText('全部升级', 'Upgrade all'), () => runUpgrade('all')],
            extra: canAct ? [uiText('仅升级 Max', 'Update Max only'), () => runUpgrade('max')] : null,
            secondary: [uiText('稍后', 'Later'), close]
          };
        }
        return {
          title: uiText(`${info.host} 版本已是最新`, `${info.host} is up to date`),
          rows,
          note: uiText(
            '远端 Antigravity 服务与 Antigravity Max 均已不低于本机版本，无需升级。如果刚在服务器上手动改过，可点「重新检查」核对，或按需重新同步 Max。',
            'Both the remote Antigravity service and Antigravity Max are already up to date. Click "Re-check" after manual changes, or re-sync Max if needed.'
          ),
          primary: [uiText('知道了', 'Done'), close],
          extra: canAct ? [uiText('重新同步 Max', 'Re-sync Max'), () => runUpgrade('max')] : null,
          secondary: canAct
            ? [checkingVersion ? uiText('检查中…', 'Checking…') : uiText('重新检查', 'Re-check'), () => void refreshRemoteVersion(), checkingVersion]
            : [uiText('关闭', 'Close'), close]
        };
      })();
      const view = colabView || (isAccount ? {
        title: uiText(`${info.host} 登录的是另一个账号`, `${info.host} is signed in to another account`),
        rows: [[uiText('本机', 'Local'), maskEmail(data.localEmail) || '—'], [uiText('远端', 'Server'), maskEmail(tab.email) || '—']],
        note: uiText('远端能用哪些模型由它登录的账号决定。点「在远端切换账号」会在那台服务器的窗口里打开 Google 登录，选本机这个账号即可；登录凭据不会被复制到服务器。',
          'The models a server offers follow its signed-in account. "Sign in on server" opens Google sign-in in that server\'s window; pick your local account. Credentials are never copied to the server.'),
        primary: !canAct
          ? [uiText('切换过去', 'Switch there'), () => { close(); void handleSwitch(info.host, tab.configFile); }]
          : [uiText('在远端切换账号', 'Sign in on server'), async () => {
            if (await act('sshTabs.relogin', { host: info.host }, 15000)) {
              env.notify?.({
                title: uiText('已打开 Google 登录', 'Google sign-in opened'),
                message: data.localEmail
                  ? uiText(`请在浏览器里选择 ${maskEmail(data.localEmail)}`, `Pick ${maskEmail(data.localEmail)} in the browser`)
                  : uiText('请在浏览器里选择本机使用的账号', 'Pick the account you use locally')
              });
            }
          }],
        secondary: [uiText('忽略这台', 'Ignore'), () => void act('sshTabs.ignoreAccount', { host: info.host, ignore: true }, 10000)]
      } : upgradeView);
      const { title, rows, note, primary, secondary, extra } = view;
      const top = Math.min((win?.innerHeight || 800) - 260, (info.rect?.bottom || STRIP_H) + 8);
      const left = Math.min(Math.max(12, (info.rect?.left || 12) - 8), Math.max(12, (win?.innerWidth || 1280) - 356));
      return h(R.Fragment, null,
        h('div', { className: 'agy-ssh-popover-mask', onClick: working ? undefined : close }),
        h('div', {
          className: 'agy-ssh-popover',
          role: 'dialog',
          'aria-modal': true,
          'aria-label': title,
          'data-testid': 'agy-ssh-host-card',
          style: { top: `${top}px`, left: `${left}px` },
          onKeyDown: event => { if (event.key === 'Escape' && !working) close(); }
        },
          h('strong', { style: { fontSize: 13 } }, title),
          h('div', { className: 'agy-ssh-card-kv' }, rows.flatMap(([label, value]) => [h('span', { key: `${label}k` }, label), h('b', { key: `${label}v` }, value)])),
          info.kind === 'upgrade' && checkingVersion && h('div', { className: 'agy-ssh-card-note', style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('span', { className: 'agy-ssh-tab-spinner' }),
            uiText('正在核对远端实时版本…', 'Checking live remote versions…')
          ),
          h('div', { className: 'agy-ssh-card-note' }, note),
          !canAct && h('div', { className: 'agy-ssh-card-note' }, uiText('请在本机窗口或这台服务器自己的窗口里操作。', 'Act from the local window or this server\'s own window.')),
          error && h('div', { role: 'alert', style: { color: 'var(--error, #ef4444)', fontSize: 11.5 } }, error),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'agy-ssh-tab', disabled: working || Boolean(secondary[2]), onClick: secondary[1] }, secondary[0]),
            extra && h('button', { type: 'button', className: 'agy-ssh-btn-ghost', disabled: working, onClick: extra[1] }, extra[0]),
            h('button', {
              type: 'button',
              className: 'agy-ssh-pop-btn',
              autoFocus: true,
              disabled: working,
              // The third entry marks a destructive action.
              style: primary[2] ? { background: 'var(--error, #ef4444)', borderColor: 'var(--error, #ef4444)', color: '#fff' } : undefined,
              onClick: primary[1]
            }, primary[0])
          )
        )
      );
    }

    const fmtSize = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;
    function describeSkillSync(job, uiText) {
      const seconds = Math.max(0, Math.round((Date.now() - (job.startedAt || Date.now())) / 1000));
      if (job.phase === 'connecting') {
        return {
          percent: 8,
          shortLabel: uiText('连接中…', 'Connecting…'),
          stripText: uiText(
            `正在同步 ${job.totalCount} 个 Skill 到 ${job.host}：连接服务器（${seconds} 秒）`,
            `Syncing ${job.totalCount} skills to ${job.host}: connecting (${seconds}s)`
          ),
          dialogText: uiText(
            `正在连接 ${job.host} 准备上传 ${job.totalCount} 个 Skill（${fmtSize(job.totalBytes)}，${seconds} 秒）…`,
            `Connecting to ${job.host} to upload ${job.totalCount} skills (${fmtSize(job.totalBytes)}, ${seconds}s)…`
          )
        };
      }
      if (job.phase === 'verifying') {
        return {
          percent: 94,
          shortLabel: uiText('校验中…', 'Verifying…'),
          stripText: uiText(
            `正在同步 Skill 到 ${job.host}：已传完 ${fmtSize(job.totalBytes)}，正在校验写入（${seconds} 秒）`,
            `Syncing skills to ${job.host}: verifying ${fmtSize(job.totalBytes)} (${seconds}s)`
          ),
          dialogText: uiText(
            `已上传 ${fmtSize(job.totalBytes)}，正在服务器上校验并替换 ${job.totalCount} 个 Skill（${seconds} 秒）…`,
            `Uploaded ${fmtSize(job.totalBytes)}; verifying and replacing ${job.totalCount} skills on server (${seconds}s)…`
          )
        };
      }
      const ratio = job.totalBytes > 0 ? Math.min(1, job.uploadedBytes / job.totalBytes) : 0;
      const uploadPct = job.totalBytes > 0 ? Math.round(ratio * 100) : 0;
      const percent = Math.max(10, Math.min(88, 10 + Math.round(ratio * 78)));
      const shownUploaded = job.totalBytes > 0 ? Math.min(job.uploadedBytes, job.totalBytes) : job.uploadedBytes;
      const sizeText = job.totalBytes > 0
        ? `${fmtSize(shownUploaded)} / ${fmtSize(job.totalBytes)}（${uploadPct}%）`
        : fmtSize(shownUploaded);
      return {
        percent,
        shortLabel: job.totalBytes > 0 ? `${uploadPct}%` : uiText('上传中…', 'Uploading…'),
        stripText: uiText(
          `正在同步 Skill 到 ${job.host}：已上传 ${sizeText}`,
          `Syncing skills to ${job.host}: uploaded ${sizeText}`
        ),
        dialogText: uiText(
          `正在后台上传 ${job.totalCount} 个 Skill：${sizeText}`,
          `Uploading ${job.totalCount} skills in background: ${sizeText}`
        )
      };
    }
    // The dialog lives in the local window: only it may copy this computer's skills to a server.
    function openSkillSync(host) {
      if (!host) return;
      if (data.currentHost || currentSshHostFromWindow()) {
        void env.request('sshSkills.openInLocal', { host }, 30000).catch(err => env.notify?.({ title: env.uiText('打开失败', 'Could not open'), message: err?.message || String(err) }));
        return;
      }
      skillDialogHost = host;
      popoverOpen = false;
      contextMenu = null;
      card = null;
      skillPrompt = null;
      emit();
    }

    // Offered once after a server window opens and lacks some of this computer's skills.
    function SkillPromptCard({ info, onClose }) {
      const uiText = env.uiText;
      return h('div', {
        className: 'agy-ssh-popover',
        role: 'dialog',
        'aria-label': uiText('同步本机 Skill', 'Sync local skills'),
        'data-testid': 'agy-skill-prompt',
        style: { top: `${STRIP_H + 8}px`, right: '16px', left: 'auto' }
      },
        h('strong', { style: { fontSize: 13 } }, uiText(`${info.host} 上还没有你本机的 ${info.missing} 个 skill`, `${info.host} lacks ${info.missing} of your local skills`)),
        h('div', { className: 'agy-ssh-card-note' }, uiText(`本机共 ${info.total} 个。可以挑几个复制过去，新开的对话就能用。`, `You have ${info.total}. Copy the ones you want; new conversations there can use them.`)),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', className: 'agy-ssh-link-btn', style: { color: 'var(--muted-foreground)' }, onClick: () => { onClose(); void env.request('sshSkills.mute', { host: info.host }, 10000).catch(() => {}); } }, uiText('这台不再提醒', 'Don\'t ask for this server')),
          h('button', { type: 'button', className: 'agy-ssh-btn-ghost', onClick: onClose }, uiText('以后再说', 'Later')),
          h('button', { type: 'button', className: 'agy-ssh-pop-btn', autoFocus: true, onClick: () => { onClose(); openSkillSync(info.host); } }, uiText('选择同步…', 'Choose…')))
      );
    }

    const SKILL_STATE = { missing: ['服务器上没有', 'Not on server'], same: ['已一致', 'Same'], different: ['内容不同', 'Different'] };
    function SkillSyncDialog({ host, onClose }) {
      const uiText = env.uiText;
      const [, force] = R.useState(0);
      const [state, setState] = R.useState(() => ({ loading: true, error: skillSyncErrors.get(host) || '', skills: [], remoteCount: 0 }));
      const [selected, setSelected] = R.useState(() => new Set());
      const [filter, setFilter] = R.useState('');
      const [starting, setStarting] = R.useState(false);
      R.useEffect(() => {
        const fn = () => force(n => n + 1);
        const onDone = (doneHost, syncedNames) => {
          if (doneHost !== host || !Array.isArray(syncedNames) || !syncedNames.length) return;
          const syncedSet = new Set(syncedNames);
          setSelected(prev => {
            const next = new Set(prev);
            for (const name of syncedSet) next.delete(name);
            return next;
          });
          setState(prev => ({
            ...prev,
            error: '',
            skills: prev.skills.map(skill => syncedSet.has(skill.name) ? { ...skill, state: 'same' } : skill)
          }));
        };
        listeners.add(fn);
        skillSyncDoneListeners.add(onDone);
        return () => {
          listeners.delete(fn);
          skillSyncDoneListeners.delete(onDone);
        };
      }, [host]);
      R.useEffect(() => {
        let live = true;
        env.request('sshSkills.status', { host }, 90000)
          .then(res => {
            if (!live) return;
            if (res?.syncing?.host === host && !skillSyncJobs.has(host)) {
              skillSyncJobs.set(host, { ...res.syncing, startedAt: Number(res.syncing.startedAt) || Date.now() });
            }
            setState({ loading: false, error: skillSyncErrors.get(host) || '', skills: res.skills || [], remoteCount: res.remoteCount || 0 });
          })
          .catch(err => { if (live) setState(prev => ({ ...prev, loading: false, error: err?.message || String(err) })); });
        return () => { live = false; };
      }, [host]);
      const activeJob = skillSyncJobs.get(host) || null;
      const jobProgress = activeJob ? describeSkillSync(activeJob, uiText) : null;
      const bgError = skillSyncErrors.get(host) || '';
      const syncing = starting || Boolean(activeJob);
      const query = filter.trim().toLowerCase();
      const shown = state.skills.filter(skill => !query || skill.name.toLowerCase().includes(query) || skill.description.toLowerCase().includes(query));
      const chosen = state.skills.filter(skill => selected.has(skill.name));
      const bytes = chosen.reduce((sum, skill) => sum + skill.sizeBytes, 0);
      const missing = state.skills.filter(skill => skill.state === 'missing').length;
      const pick = (skills, on) => setSelected(prev => {
        const next = new Set(on === 'only' ? [] : prev);
        for (const skill of skills) on === false ? next.delete(skill.name) : next.add(skill.name);
        return next;
      });
      const sync = async () => {
        if (syncing || !chosen.length) return;
        setStarting(true);
        skillSyncErrors.delete(host);
        setState(prev => ({ ...prev, error: '' }));
        try {
          const res = await env.request('sshSkills.sync', { host, names: chosen.map(skill => skill.name) }, 30000);
          if (res?.error) throw new Error(res.error);
          if (res?.job?.host) {
            const prev = skillSyncJobs.get(host);
            skillSyncJobs.set(host, { ...res.job, startedAt: prev?.startedAt || Number(res.job.startedAt) || Date.now() });
            emit();
          }
          onClose();
        } catch (err) {
          setState(prev => ({ ...prev, error: err?.message || String(err) }));
        } finally {
          setStarting(false);
        }
      };
      const displayError = state.error || bgError;
      return h('div', {
        className: 'agy-ssh-dialog-mask',
        'data-testid': 'agy-skill-dialog',
        onMouseDown: ev => { if (ev.target === ev.currentTarget) onClose(); },
        onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
      },
        h('div', { className: 'agy-ssh-dialog agy-skill-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'agy-skill-title' },
          h('div', { className: 'agy-ssh-dialog-head' },
            h('div', null,
              h('h2', { id: 'agy-skill-title', className: 'agy-ssh-dialog-title' }, uiText(`同步 Skill 到 ${host}`, `Sync skills to ${host}`)),
              h('p', { className: 'agy-ssh-dialog-sub' }, state.loading
                ? uiText('正在对比本机和服务器上的 skill…', 'Comparing local and server skills…')
                : uiText(`本机 ${state.skills.length} 个，服务器上缺 ${missing} 个`, `${state.skills.length} local, ${missing} missing on the server`))),
            h('button', { type: 'button', className: 'agy-ssh-link-btn', style: { color: 'var(--muted-foreground)', fontSize: 16, lineHeight: 1 }, 'aria-label': uiText('关闭', 'Close'), onClick: onClose }, '×')),
          h('div', { className: 'agy-skill-body' },
            jobProgress && h('div', { className: 'agy-skill-progress', 'data-testid': 'agy-skill-upload-progress', role: 'status' },
              h('div', { className: 'agy-skill-progress-head' },
                h('span', { className: 'agy-ssh-tab-spinner' }),
                h('span', null, jobProgress.dialogText)),
              h('div', { className: 'agy-skill-progress-track', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': jobProgress.percent },
                h('div', { className: 'agy-skill-progress-fill', style: { width: `${jobProgress.percent}%` } })),
              h('div', { className: 'agy-srv-note' }, uiText('可随时关闭此窗口，后台会继续传输并在顶栏显示进度。', 'You can close this dialog anytime; upload continues in the background with progress in the top bar.'))),
            h('div', { className: 'agy-skill-tools' },
              h('input', { className: 'agy-ssh-pop-input', value: filter, placeholder: uiText('筛选 skill…', 'Filter skills…'), 'aria-label': uiText('筛选 skill', 'Filter skills'), onChange: ev => setFilter(ev.target.value) }),
              h('button', { type: 'button', className: 'agy-ssh-btn-ghost', 'data-testid': 'agy-skill-all', disabled: syncing || !shown.length, onClick: () => pick(shown, true) }, uiText('全选', 'All')),
              h('button', { type: 'button', className: 'agy-ssh-btn-ghost', disabled: syncing || !selected.size, onClick: () => pick(shown, false) }, uiText('全不选', 'None')),
              h('button', { type: 'button', className: 'agy-ssh-btn-ghost', 'data-testid': 'agy-skill-missing', disabled: syncing || !missing, onClick: () => pick(state.skills.filter(skill => skill.state === 'missing'), 'only') }, uiText('只选缺少的', 'Missing only'))),
            state.loading
              ? h('div', { className: 'agy-srv-note' }, uiText('读取中…', 'Loading…'))
              : h('div', { className: 'agy-skill-list', role: 'group', 'aria-label': uiText('本机 skill', 'Local skills') },
                shown.length ? shown.map(skill => h('label', { key: skill.name, className: 'agy-skill-row', 'data-testid': 'agy-skill-row', 'data-name': skill.name },
                  h('input', { type: 'checkbox', checked: selected.has(skill.name), disabled: syncing, onChange: ev => pick([skill], ev.target.checked) }),
                  h('span', { className: 'agy-skill-name', title: skill.name }, skill.name),
                  h('span', { className: 'agy-skill-size', 'data-big': skill.sizeBytes >= 10485760 ? '' : undefined, title: skill.sizeBytes >= 10485760 ? uiText('较大，传输会慢一些', 'Large; slower to copy') : undefined }, fmtSize(skill.sizeBytes)),
                  h('span', { className: 'agy-ssh-chip', 'data-open': skill.state === 'same' ? '' : undefined, 'data-state': skill.state }, uiText(...SKILL_STATE[skill.state])),
                  skill.description && h('span', { className: 'agy-skill-desc', title: skill.description }, skill.description)))
                  : h('div', { className: 'agy-srv-note', style: { padding: 10 } }, state.skills.length ? uiText('没有匹配的 skill。', 'No matching skills.') : uiText('本机 ~/.gemini/config/skills 里没有 skill。', 'No skills in ~/.gemini/config/skills.'))),
            displayError && h('div', { role: 'alert', style: { color: 'var(--error, #ef4444)', fontSize: 11.5, whiteSpace: 'pre-wrap' } }, displayError),
            h('div', { className: 'agy-srv-note' }, uiText(
              '复制到服务器的 ~/.gemini/config/skills。同名的会被本机版本整个替换，服务器上独有的不会动。skill 里的文件（包括配置和密钥）会原样复制。',
              'Copied to ~/.gemini/config/skills on the server. Same-named skills are replaced by this computer\'s copy; others there are left alone. Every file in a skill, configs and keys included, is copied as is.'))),
          h('div', { className: 'agy-ssh-dialog-foot', style: { alignItems: 'center' } },
            h('span', { className: 'agy-srv-note', style: { marginRight: 'auto' } }, activeJob
              ? uiText(`正在后台同步 ${activeJob.totalCount} 个（约 ${fmtSize(activeJob.totalBytes)}）`, `Syncing ${activeJob.totalCount} in background (about ${fmtSize(activeJob.totalBytes)})`)
              : uiText(`已选 ${chosen.length} 个，约 ${fmtSize(bytes)}`, `${chosen.length} selected, about ${fmtSize(bytes)}`)),
            h('button', { type: 'button', className: 'agy-ssh-btn-ghost', onClick: onClose }, uiText('关闭', 'Close')),
            h('button', { type: 'button', className: 'agy-ssh-pop-btn', 'data-testid': 'agy-skill-sync', disabled: syncing || !chosen.length, onClick: () => void sync() },
              activeJob
                ? uiText(`后台同步中（${jobProgress.shortLabel}）`, `Syncing (${jobProgress.shortLabel})`)
                : starting
                  ? uiText('启动中…', 'Starting…')
                  : uiText(`同步 ${chosen.length} 个`, `Sync ${chosen.length}`))))
      );
    }

    // Server manager (top strip panel): status, GPUs and Antigravity tasks of every server, plus hide/notes/edit.
    const SERVER_STATUS = {
      online: ['open', '在线', 'Online'],
      off: ['failed', '连不上', 'Unreachable'],
      auth: ['failed', '登录被拒', 'Login refused'],
      hostkey: ['failed', '指纹变了', 'Host key changed'],
      error: ['failed', '检测出错', 'Check failed']
    };
    const CONV_STATE = { running: ['在跑', 'Running'], done: ['已完成', 'Done'], error: ['出错', 'Error'], stalled: ['停住了', 'Stalled'] };
    const ago = sec => {
      const s = Math.max(0, Math.round(sec));
      return s < 60 ? env.uiText(`${s} 秒前`, `${s}s ago`)
        : s < 3600 ? env.uiText(`${Math.round(s / 60)} 分钟前`, `${Math.round(s / 60)}m ago`)
          : s < 86400 ? env.uiText(`${Math.round(s / 3600)} 小时前`, `${Math.round(s / 3600)}h ago`)
            : env.uiText(`${Math.round(s / 86400)} 天前`, `${Math.round(s / 86400)}d ago`);
    };
    const gb = mb => mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)}G` : `${Math.round(mb)}M`;
    // Open windows first, then servers with running tasks, online, not checked, problems, and off last.
    const serverRank = row => row.open ? 0 : !row.check ? 3 : row.check.status === 'online'
      ? (row.check.convs?.some(conv => conv.state === 'running') ? 1 : 2) : row.check.status === 'off' ? 5 : 4;

    function ServerManager() {
      const uiText = env.uiText;
      const [rows, setRows] = R.useState(null);
      const [loadError, setLoadError] = R.useState('');
      const [checking, setChecking] = R.useState(() => new Set());
      const [batch, setBatch] = R.useState(null); // { done, total } while "check all" runs
      const [filter, setFilter] = R.useState('');
      const [showHidden, setShowHidden] = R.useState(false);
      const [editing, setEditing] = R.useState(null); // { host, note, hostName, user, port, inConfig, saving, error }
      const live = R.useRef({ mounted: true, rows: null, busy: false });
      live.current.rows = rows;
      const inSshWindow = Boolean(data.currentHost || currentSshHostFromWindow());

      const load = async () => {
        try {
          const res = await env.request('sshServers.list', {}, 15000);
          if (!live.current.mounted) return;
          const list = res.servers || [];
          setRows(list); setLoadError('');
          live.current.rows = list;
          // Opening the panel should not show a 40-minute-old state: re-check rows older than 5 minutes.
          const stale = list.filter(row => !row.hidden && !row.manualOnly && !(Date.now() - (row.check?.at || 0) < 300000)).map(row => row.host);
          void checkMany(stale, { quiet: true });
        } catch (err) { if (live.current.mounted) setLoadError(err?.message || String(err)); }
      };
      const patchRow = (host, patch) => setRows(prev => prev?.map(row => row.host === host ? { ...row, ...patch } : row));
      const checkOne = async host => {
        setChecking(prev => new Set(prev).add(host));
        try {
          const res = await env.request('sshServers.check', { host }, 45000);
          if (live.current.mounted) patchRow(host, { check: res.check });
        } catch (err) {
          if (live.current.mounted) patchRow(host, { check: { status: 'error', message: err?.message || String(err), at: Date.now() } });
        } finally {
          if (live.current.mounted) setChecking(prev => { const next = new Set(prev); next.delete(host); return next; });
        }
      };
      const checkMany = async (hosts, { quiet = false } = {}) => {
        if (live.current.busy || !hosts.length) return;
        live.current.busy = true;
        let done = 0;
        if (!quiet) setBatch({ done, total: hosts.length });
        const queue = [...hosts];
        const worker = async () => {
          while (queue.length && live.current.mounted) {
            await checkOne(queue.shift());
            done++;
            if (!quiet && live.current.mounted) setBatch({ done, total: hosts.length });
          }
        };
        try { await Promise.all(Array.from({ length: Math.min(12, hosts.length) }, worker)); }
        finally { live.current.busy = false; if (live.current.mounted) setBatch(null); }
      };

      R.useEffect(() => {
        live.current.mounted = true;
        if (inSshWindow) return undefined;
        void load();
        // While this page is open, servers that were online keep their GPU and task numbers fresh.
        const timer = setInterval(() => {
          const online = (live.current.rows || []).filter(row => !row.hidden && !row.manualOnly && row.check?.status === 'online').map(row => row.host);
          void checkMany(online, { quiet: true });
        }, 60000);
        return () => { live.current.mounted = false; clearInterval(timer); };
      }, []);

      if (inSshWindow) return h('div', { className: 'agy-srv-note' }, uiText('请在本机窗口管理服务器。', 'Manage servers from the local window.'));
      if (!rows) return h('div', { className: 'agy-srv-note', role: loadError ? 'alert' : undefined }, loadError || uiText('正在读取服务器列表…', 'Loading servers…'));

      const hiddenCount = rows.filter(row => row.hidden).length;
      const offHosts = rows.filter(row => !row.hidden && row.check?.status === 'off').map(row => row.host);
      const query = filter.trim().toLowerCase();
      const shown = rows
        .filter(row => row.hidden === showHidden)
        .filter(row => !query || [row.host, row.detail, row.note].some(value => String(value || '').toLowerCase().includes(query)))
        .sort((a, b) => serverRank(a) - serverRank(b));
      const setHidden = async (hosts, hidden) => {
        try {
          await env.request('sshServers.hide', { hosts, hidden }, 15000);
          await load();
          return true;
        } catch (err) {
          env.notify?.({ title: uiText('操作失败', 'Operation failed'), message: err?.message || String(err) });
          return false;
        }
      };
      const cleanUp = async () => {
        if (!await setHidden(offHosts, true)) return;
        env.notify?.({
          title: uiText(`已隐藏 ${offHosts.length} 台连不上的服务器`, `Hid ${offHosts.length} unreachable servers`),
          message: uiText('~/.ssh/config 没有改动；在「已隐藏」里可以恢复。', '~/.ssh/config is unchanged; restore them under Hidden.')
        });
      };
      const saveEdit = async () => {
        const row = rows.find(item => item.host === editing.host);
        setEditing(prev => ({ ...prev, saving: true, error: '' }));
        try {
          if (editing.note !== (row.note || '')) await env.request('sshServers.note', { host: row.host, note: editing.note }, 10000);
          if (row.inConfig && (editing.hostName !== row.hostName || editing.user !== row.user || String(editing.port) !== String(row.port))) {
            await env.request('sshServers.edit', { host: row.host, hostName: editing.hostName.trim(), user: editing.user.trim(), port: Number(editing.port) || 0 }, 10000);
          }
          setEditing(null);
          await load();
        } catch (err) {
          setEditing(prev => prev && { ...prev, saving: false, error: err?.message || String(err) });
        }
      };

      const resources = check => {
        const items = [];
        items.push(check.gpus?.length
          ? h('span', { key: 'gpu' }, 'GPU ', check.gpus.map((gpu, i) => h(R.Fragment, { key: i },
            i > 0 && '，',
            `${gpu.name} `,
            h('b', { 'data-level': gpu.util >= 80 ? 'busy' : gpu.util < 10 ? 'idle' : undefined }, `${gpu.util}%`),
            ` ${gb(gpu.memUsedMb)}/${gb(gpu.memTotalMb)}`)))
          : h('span', { key: 'gpu' }, uiText('无 GPU', 'No GPU')));
        if (check.mem) items.push(h('span', { key: 'mem' }, uiText('内存 余 ', 'RAM free '), h('b', null, gb(check.mem.availMb)), `/${gb(check.mem.totalMb)}`));
        if (check.disks?.length) items.push(h('span', { key: 'disk' }, uiText('磁盘 ', 'Disk '), check.disks.map((disk, i) => h(R.Fragment, { key: disk.mount },
          i > 0 && '，', `${disk.mount} ${uiText('余', 'free')} `,
          h('b', { 'data-level': disk.availMb < disk.totalMb * 0.1 ? 'busy' : undefined }, gb(disk.availMb))))));
        return h('div', { className: 'agy-srv-res' }, items);
      };

      const renderRow = row => {
        const check = row.check;
        const [dot, zh, en] = check ? (SERVER_STATUS[check.status] || SERVER_STATUS.error) : ['closed', '', ''];
        const busy = checking.has(row.host);
        const age = check ? ago((Date.now() - check.at) / 1000) : '';
        const statusText = !check
          ? (row.wsl
            ? uiText('未检测（本机 WSL，点「检测」或「连接」时自动配置 SSH 通道）', 'Not checked (local WSL; SSH bridge is set up on Check or Connect)')
            : row.manualOnly
              ? uiText('未检测（经 ProxyCommand 连接，可能开机计费，只在你点「检测」时才连）', 'Not checked (uses a ProxyCommand that may start a paid machine; checked only on request)')
              : uiText('未检测', 'Not checked'))
          : uiText(`${zh}，${age}检测`, `${en}, checked ${age}`);
        const running = check?.convs?.filter(conv => conv.state === 'running').length || 0;
        const isEditing = editing?.host === row.host;
        const field = (key, label, props = {}) => h('input', {
          className: 'agy-ssh-pop-input', value: editing[key], 'aria-label': label, placeholder: label, spellCheck: false, autoComplete: 'off',
          onChange: ev => setEditing(prev => ({ ...prev, [key]: ev.target.value, error: '' })), ...props
        });
        return h('div', { className: 'agy-srv-row', key: row.host, 'data-testid': 'agy-srv-row', 'data-host': row.host, 'data-dim': row.hidden ? '' : undefined },
          h('div', { className: 'agy-srv-head' },
            busy ? h('span', { className: 'agy-ssh-tab-spinner' }) : h('span', { className: 'agy-ssh-tab-dot', 'data-state': dot }),
            h('span', { className: 'agy-srv-name', title: row.host }, row.host),
            row.wsl && h('span', { className: 'agy-ssh-chip' }, row.wsl.running ? uiText('WSL 运行中', 'WSL Running') : 'WSL'),
            row.note && h('span', { className: 'agy-ssh-chip', title: row.note }, row.note),
            row.open && h('span', { className: 'agy-ssh-chip', 'data-open': '' }, uiText('窗口已开', 'Window open')),
            h('span', { className: 'agy-srv-actions' },
              !row.hidden && check?.wslSshdMissing?.canAutoInstall && h('button', {
                type: 'button',
                className: 'agy-ssh-link-btn',
                'data-testid': 'agy-srv-wsl-install',
                disabled: switchingHost !== null,
                onClick: ev => {
                  const info = check.wslSshdMissing;
                  card = {
                    host: row.host,
                    kind: 'wslSshd',
                    distro: info.distro,
                    packageManager: info.packageManager,
                    installCommand: info.installCommand,
                    after: 'check',
                    onInstalled: () => (live.current.mounted ? checkOne(row.host) : undefined),
                    rect: ev.currentTarget.getBoundingClientRect?.()
                  };
                  emit();
                }
              }, uiText('一键安装 openssh-server', 'Install openssh-server')),
              !row.hidden && h('button', { type: 'button', className: 'agy-ssh-link-btn', onClick: () => void handleSwitch(row.host) }, row.open ? uiText('切换', 'Switch') : uiText('连接', 'Connect')),
              !row.hidden && h('button', { type: 'button', className: 'agy-ssh-link-btn', disabled: busy, onClick: () => void checkOne(row.host) }, busy ? uiText('检测中…', 'Checking…') : uiText('检测', 'Check')),
              !row.hidden && (check?.status === 'online' || skillSyncJobs.has(row.host)) && (() => {
                const sJob = skillSyncJobs.get(row.host);
                const sLabel = sJob ? `Skill (${describeSkillSync(sJob, uiText).shortLabel})` : 'Skill';
                return h('button', { type: 'button', className: 'agy-ssh-link-btn', 'data-testid': 'agy-srv-skills', onClick: () => openSkillSync(row.host) }, sLabel);
              })(),
              h('button', {
                type: 'button', className: 'agy-ssh-link-btn',
                onClick: () => setEditing(isEditing ? null : { host: row.host, note: row.note || '', hostName: row.hostName || '', user: row.user || '', port: String(row.port || 22), inConfig: row.inConfig, saving: false, error: '' })
              }, uiText('编辑', 'Edit')),
              h('button', { type: 'button', className: 'agy-ssh-link-btn', onClick: () => void setHidden([row.host], !row.hidden) }, row.hidden ? uiText('恢复', 'Restore') : uiText('隐藏', 'Hide'))
            )
          ),
          h('div', { className: 'agy-srv-sub', title: check?.message || undefined }, [row.detail, statusText].filter(Boolean).join('    ')),
          check && check.status !== 'online' && check.message && h('div', { className: 'agy-srv-sub' }, check.message.split('\n').at(-1)),
          check?.status === 'online' && resources(check),
          check?.status === 'online' && h(R.Fragment, null,
            h('div', { className: 'agy-srv-sub' }, check.convs?.length
              ? uiText(`Antigravity 对话：${running} 个在跑`, `Antigravity: ${running} running`)
              : uiText('这台还没有 Antigravity 对话', 'No Antigravity conversations here yet')),
            (check.convs || []).map((conv, i) => h('div', { className: 'agy-srv-conv', key: i },
              h('span', { 'data-state': conv.state }, uiText(...CONV_STATE[conv.state] || CONV_STATE.stalled)),
              h('span', { title: conv.title }, conv.title || uiText('（无标题）', '(untitled)')),
              h('span', null, ago(conv.ageSec + (Date.now() - check.at) / 1000))))
          ),
          isEditing && h('form', { className: 'agy-srv-edit', onSubmit: ev => { ev.preventDefault(); void saveEdit(); } },
            field('note', uiText('备注（只存在 Max 里，比如「项目 A 训练」）', 'Note (kept in Max only)'), { autoFocus: true, maxLength: 80 }),
            row.inConfig && field('hostName', uiText('地址', 'Host')),
            row.inConfig && field('user', uiText('用户名', 'User')),
            row.inConfig && field('port', uiText('端口', 'Port'), { inputMode: 'numeric' }),
            h('div', { className: 'agy-srv-edit-foot' },
              h('span', { className: 'agy-srv-note', role: editing.error ? 'alert' : undefined, style: editing.error ? { color: 'var(--error, #ef4444)' } : undefined },
                editing.error || (row.inConfig ? uiText('地址、用户名和端口会写进 ~/.ssh/config。', 'Host, user and port are written to ~/.ssh/config.') : uiText('这台不在 ~/.ssh/config 里，只能改备注。', 'Not in ~/.ssh/config; only the note can change.'))),
              h('button', { type: 'button', className: 'agy-ssh-btn-ghost', onClick: () => setEditing(null) }, uiText('取消', 'Cancel')),
              h('button', { type: 'submit', className: 'agy-ssh-pop-btn', disabled: editing.saving }, editing.saving ? uiText('保存中…', 'Saving…') : uiText('保存', 'Save')))
          )
        );
      };

      const checkable = rows.filter(row => !row.hidden && !row.manualOnly).map(row => row.host);
      return h('div', { className: 'agy-srv', 'data-testid': 'agy-srv-manager' },
        h('div', { className: 'agy-srv-bar' },
          h('input', { className: 'agy-ssh-pop-input', value: filter, placeholder: uiText('筛选：名称、地址或备注', 'Filter by name, address or note'), 'aria-label': uiText('筛选服务器', 'Filter servers'), onChange: ev => setFilter(ev.target.value) }),
          h('button', { type: 'button', className: 'agy-ssh-pop-btn', 'data-testid': 'agy-srv-check-all', disabled: Boolean(batch) || !checkable.length, onClick: () => void checkMany(checkable) },
            batch ? uiText(`检测中 ${batch.done}/${batch.total}`, `Checking ${batch.done}/${batch.total}`) : uiText('检测全部', 'Check all')),
          h('button', { type: 'button', className: 'agy-ssh-btn-ghost', 'data-testid': 'agy-srv-cleanup', disabled: !offHosts.length || Boolean(batch), onClick: () => void cleanUp() },
            uiText(`隐藏连不上的（${offHosts.length}）`, `Hide unreachable (${offHosts.length})`))
        ),
        h('div', { className: 'agy-srv-bar' },
          h('div', { className: 'agy-ssh-seg', role: 'radiogroup', 'aria-label': uiText('显示哪些服务器', 'Which servers') },
            h('button', { type: 'button', role: 'radio', 'aria-checked': String(!showHidden), onClick: () => setShowHidden(false) }, uiText(`服务器（${rows.length - hiddenCount}）`, `Servers (${rows.length - hiddenCount})`)),
            h('button', { type: 'button', role: 'radio', 'aria-checked': String(showHidden), 'data-testid': 'agy-srv-hidden-tab', onClick: () => setShowHidden(true) }, uiText(`已隐藏（${hiddenCount}）`, `Hidden (${hiddenCount})`))
          )
        ),
        h('div', { className: 'agy-srv-note' }, uiText(
          '「检测」只读：一次 SSH 看在线状态、GPU、内存、磁盘和最近 5 个 Antigravity 对话，不改服务器上的东西。用 ProxyCommand 连接的（比如 Colab）不参与「检测全部」，免得开机计费。隐藏只影响 Max 的列表。',
          '"Check" is read-only: one SSH call for status, GPUs, memory, disks and the latest 5 Antigravity conversations. Servers behind a ProxyCommand (e.g. Colab) are skipped by "Check all" so no paid machine starts. Hiding only affects Max\'s lists.')),
        shown.length ? shown.map(renderRow) : h('div', { className: 'agy-srv-note' }, showHidden ? uiText('没有隐藏的服务器。', 'No hidden servers.') : uiText('没有匹配的服务器。', 'No matching servers.'))
      );
    }

    // Windows/Linux paint native caption buttons over the page; match them to the strip.
    function setCaptionHeight(height) {
      const native = globalThis.electronNative;
      if (env.isMac || typeof native?.setTitleBarOverlay !== 'function' || native.customWindowControls === true) return;
      try { void Promise.resolve(native.setTitleBarOverlay({ height })).catch(() => {}); } catch {}
    }

    function ensureOverlay() {
      if (!doc?.body || !globalThis.ReactDOM?.createRoot || !globalThis.ReactDOM?.createPortal) return;
      if (!overlayMount) {
        overlayMount = doc.createElement('div');
        overlayMount.setAttribute('data-agy-powertools-root', 'ssh-tabs-overlay');
        overlayRoot = globalThis.ReactDOM.createRoot(overlayMount);
        overlayRoot.render(h(TopBarHost));
      }
      if (!overlayMount.isConnected) doc.body.appendChild(overlayMount);
      if (!doc.documentElement.hasAttribute('data-agy-ssh-strip')) {
        doc.documentElement.setAttribute('data-agy-ssh-strip', '');
        setCaptionHeight(STRIP_H);
      }
    }

    function removeOverlay() {
      overlayMount?.remove?.();
      if (doc?.documentElement?.hasAttribute('data-agy-ssh-strip')) {
        doc.documentElement.removeAttribute('data-agy-ssh-strip');
        setCaptionHeight(NATIVE_CAPTION_H);
      }
    }

    const onWindowFocus = () => {
      if (enabled) ensureOverlay();
      void refreshData().then(latest => {
        if (disposed || !enabled) return;
        const curHost = latest?.currentHost || currentSshHostFromWindow();
        for (const tab of latest?.tabs || []) {
          if (!tab.open || tabIssue(tab) !== 'upgrade') continue;
          if (curHost && curHost !== tab.host) continue;
          void env.request('sshTabs.checkVersion', { host: tab.host }, 15000).catch(() => {});
        }
      });
    };
    win?.addEventListener('focus', onWindowFocus);
    globalThis.__agySshTabsRefresh = () => { void refreshData(); };
    globalThis.__agyColabExpired = items => {
      if (!Array.isArray(items) || !items.length) return;
      env.notify?.({
        title: env.uiText('Colab 运行时已结束', 'Colab runtime ended'),
        message: items.map(({ alias, driveFolder }) => `${alias}: Drive / ${driveFolder}`).join('\n')
      });
      void refreshData();
    };
    globalThis.__agyOpenSkillSync = host => openSkillSync(String(host || ''));
    globalThis.__agySkillPrompt = info => { if (info?.host) { skillPrompt = { host: String(info.host), missing: Number(info.missing) || 0, total: Number(info.total) || 0 }; emit(); } };
    globalThis.__agySkillSyncProgress = update => {
      const host = String(update?.host || '');
      if (!host) return;
      const phase = String(update?.phase || '');
      if (phase === 'done') {
        skillSyncJobs.delete(host);
        skillSyncErrors.delete(host);
        const synced = Array.isArray(update?.synced) ? update.synced : [];
        for (const fn of skillSyncDoneListeners) { try { fn(host, synced); } catch {} }
        if (update?.notify) {
          const count = Number(update?.totalCount || synced.length) || 0;
          env.notify?.({
            title: env.uiText(`已同步 ${count} 个 skill 到 ${host}`, `Synced ${count} skills to ${host}`),
            message: env.uiText('在这台服务器上新开的对话里生效', 'New conversations on that server can use them')
          });
        }
        emit();
        return;
      }
      if (phase === 'error') {
        skillSyncJobs.delete(host);
        const errMsg = String(update?.error || '');
        if (errMsg) skillSyncErrors.set(host, errMsg);
        if (update?.notify) {
          env.notify?.({
            title: env.uiText(`同步 Skill 到 ${host} 失败`, `Failed to sync skills to ${host}`),
            message: errMsg || env.uiText('请检查服务器连接后重试', 'Check the server connection and try again')
          });
        }
        emit();
        return;
      }
      skillSyncErrors.delete(host);
      const prev = skillSyncJobs.get(host);
      skillSyncJobs.set(host, {
        host,
        phase: phase || 'uploading',
        uploadedBytes: Number(update?.uploadedBytes) || 0,
        totalBytes: Number(update?.totalBytes) || 0,
        totalCount: Number(update?.totalCount) || 0,
        names: Array.isArray(update?.names) ? update.names : (prev?.names || []),
        startedAt: prev?.startedAt || Number(update?.startedAt) || Date.now()
      });
      emit();
    };
    globalThis.__agySshTabsProgress = update => setProgress(String(update?.host || ''), String(update?.stage || ''));
    globalThis.__agySshTabsUpgradeResult = result => {
      const scope = result?.scope || 'all';
      if (result?.error) {
        const title = scope === 'max'
          ? env.uiText('远端 Antigravity Max 升级未完成', 'Remote Antigravity Max update did not finish')
          : scope === 'server'
            ? env.uiText('远端 Antigravity 服务升级未完成', 'Remote Antigravity service upgrade did not finish')
            : env.uiText('远端安装或升级未完成', 'Remote installation or upgrade did not finish');
        env.notify?.({ title, message: result.error });
        return;
      }
      if (scope === 'max') {
        env.notify?.({
          title: env.uiText('远端 Antigravity Max 已更新', 'Remote Antigravity Max updated'),
          message: result?.version
            ? env.uiText(`Antigravity Max ${result.version}（远端服务未重启）`, `Antigravity Max ${result.version} (remote service kept running)`)
            : env.uiText('Antigravity Max 已更新', 'Antigravity Max updated')
        });
        return;
      }
      if (scope === 'server') {
        env.notify?.({
          title: env.uiText('远端 Antigravity 服务已升级并重连', 'Remote Antigravity service reconnected'),
          message: appVersion ? `Antigravity ${appVersion}` : env.uiText('远端服务已重新连接', 'Reconnected to the remote service')
        });
        return;
      }
      const parts = [appVersion ? `Antigravity ${appVersion}` : '', result?.version ? `Max ${result.version}` : ''].filter(Boolean);
      env.notify?.({
        title: env.uiText('远端服务与 Max 已升级并重连', 'Remote service & Max updated'),
        message: parts.join(' / ') || env.uiText('已重新连接远端服务器', 'Reconnected to the SSH server')
      });
    };

    function sync(nextOpts = {}) {
      if (disposed) return;
      const curSettings = typeof env.options === 'function' ? env.options() : {};
      const modEnabled = typeof nextOpts.enabled === 'boolean' ? nextOpts.enabled : true;
      enabled = Boolean(modEnabled && curSettings?.sshServerTabs !== false);
      if (!enabled) {
        popoverOpen = false;
        addDialogOpen = false;
        managerRect = null;
        skillDialogHost = null;
        skillPrompt = null;
        contextMenu = null;
        card = null;
        removeOverlay();
        emit();
        return;
      }
      ensureOverlay();
      if (!hydrated && !loading) void refreshData();
      emit();
    }

    function dispose() {
      disposed = true;
      enabled = false;
      if (globalThis.__agySshTabsRefresh) delete globalThis.__agySshTabsRefresh;
      delete globalThis.__agyColabExpired;
      delete globalThis.__agySshTabsUpgradeResult;
      delete globalThis.__agyOpenSkillSync;
      delete globalThis.__agySkillPrompt;
      delete globalThis.__agySkillSyncProgress;
      delete globalThis.__agySshTabsProgress;
      skillSyncJobs.clear();
      skillSyncErrors.clear();
      skillSyncDoneListeners.clear();
      win?.removeEventListener('focus', onWindowFocus);
      try { overlayRoot?.unmount?.(); } catch {}
      removeOverlay();
      overlayRoot = null;
      overlayMount = null;
      styleEl?.remove?.();
      listeners.clear();
    }

    return { sync, refresh: refreshData, dispose, get state() { return data; } };
  };
})();
