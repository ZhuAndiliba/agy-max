(() => {
  const MODULE_ID = 'pet-bot';
  const QUIET_TIMES = ['', '21:00', '22:00', '22:30', '23:00', '23:30', '00:00', '06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '10:00'];

  globalThis.__agyCreatePetBot = function createPetBot(env = {}) {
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

    function isActive() {
      if (disposed || !hasMod(MODULE_ID)) return false;
      const opts = getOptions();
      return Boolean(opts.enabled !== false && opts.petBotEnabled === true);
    }

    async function fetchStatus() {
      if (disposed) return null;
      const res = await requestFn('petBot.status');
      if (res && typeof res === 'object') cachedStatus = res;
      return res;
    }

    async function openChat() {
      if (disposed) return { ok: false };
      const res = await requestFn('petBot.openChat');
      if (res && typeof res === 'object') cachedStatus = res;
      if (res?.chatUrl && !(Number(res.sseClients) > 0) && typeof win?.open === 'function') {
        try { win.open(res.chatUrl, '_blank', 'noopener,noreferrer'); } catch {}
      }
      return res;
    }

    async function togglePetVisibility(visible) {
      if (disposed) return { ok: false };
      const payload = typeof visible === 'boolean' ? { visible } : {};
      const res = await requestFn('petBot.toggleVisibility', payload);
      if (res && typeof res === 'object') cachedStatus = res;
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
      return await requestFn('petBot.testNotify');
    }

    function syncOptions() {
      if (disposed) return;
      if (!isActive()) {
        cachedStatus = null;
      }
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
            () => void runAction('chat', openChat, text('已发送打开对话框指令', 'Opened standalone chat')),
            { testId: 'agy-pet-open-chat', disabled: !opts.petBotEnabled || Boolean(busyAction), primary: true }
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
    }

    return {
      renderSettingsSection,
      openChat,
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
