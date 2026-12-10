import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSshTabsStore, createWindowRelay, listLocalSshConfigHosts, readRecentAppSshHosts } from './window-relay.mjs';
import { createServerStore, parseServerProbe, probeFailure } from './servers.mjs';
import { createSkillSync } from './skills.mjs';
import { createEgressTunnels, startEgressProxy } from './remote-egress.mjs';
import { installSshKey, probeHostKey } from './ssh-key.mjs';
import { createColab } from './colab.mjs';
import { createWslHosts } from './wsl-hosts.mjs';

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(pathToFileURL(join(ctx.pluginRoot, 'lib', name)).href);
  const [
    { saveHostToSshConfig, isValidProxyJump },
    { parseSshTarget, resolveSshWindowConfig, validateSshDestination },
    { antigravityUserDataDir },
    { collectPackage, encodePackage },
    { checkForUpdates, compareVersions },
    { fetchVerifiedUpdatePackage },
    { createRemoteMaxInstaller },
    { PORTABLE_SETTINGS_KEYS },
    { createCredentialVault }
  ] = await Promise.all([
    importCoreLib('ssh-config.mjs'),
    importCoreLib('ssh-remote.mjs'),
    importCoreLib('paths.mjs'),
    importCoreLib('package.mjs'),
    importCoreLib('updates.mjs'),
    importCoreLib('update-manager.mjs'),
    import('./remote-max.mjs'),
    importCoreLib('prism-service.mjs'),
    importCoreLib('credential-vault.mjs')
  ]);

  // Settings that change what Max does on the server (prompt rules, hooks) on top of the exportable UI ones.
  const remoteSettingKeys = [...PORTABLE_SETTINGS_KEYS, 'enabled', 'stageUpdates', 'efficientIO', 'pragmaticCoding'];
  const localRemoteSettings = () => {
    const current = ctx.settings?.get?.() || {};
    return Object.fromEntries(remoteSettingKeys.filter(key => Object.hasOwn(current, key)).map(key => [key, current[key]]));
  };

  const userDataDir = ctx.userDataDir || antigravityUserDataDir();
  const colab = createColab({ home: ctx.home, dataDir: ctx.dataDir, vault: createCredentialVault({ home: ctx.home }) });
  const wslHosts = ctx.wslHosts || createWslHosts({ home: ctx.home, dataDir: ctx.dataDir, platform: ctx.platform ?? process.platform });
  const isUserConfigHost = host => listLocalSshConfigHosts({ home: ctx.home }).some(c => c.alias === host);
  // Colab and discovered Windows WSL hosts live in their own ssh configs, which Antigravity only records once a window has used them.
  const configOf = host => {
    const customConfig = colab.configFor(host) || (!isUserConfigHost(host) ? wslHosts.configFor(host) : '');
    return customConfig ? { configFile: customConfig } : resolveSshWindowConfig(host, { userDataDir });
  };
  let installedBundle;
  const installRemoteMax = createRemoteMaxInstaller({
    targetOf: parseSshTarget,
    configOf,
    installedBundle: () => {
      if (!installedBundle) {
        const bundle = collectPackage(ctx.pluginRoot);
        installedBundle = { version: bundle.version, bytes: encodePackage(bundle) };
      }
      return installedBundle;
    },
    latestBundle: async currentVersion => {
      const release = await checkForUpdates({ currentVersion });
      if (release.status === 'current') return null;
      if (release.status !== 'available' || !release.canInstall) throw Error('无法获取可校验的 Antigravity Max 最新发行包');
      const { bytes } = await fetchVerifiedUpdatePackage(release.asset, release.version);
      return { version: release.version, bytes };
    },
    compareVersions
  });
  // shortcut: settings are pushed when a server window opens, not on every local change; push on settings change if users ask.
  const syncRemote = (host, options = {}) => installRemoteMax(host, { ...options, settings: localRemoteSettings() });

  // Hosts that cannot reach Google directly borrow this desktop's network: the local Antigravity can, by definition.
  const sshTargetArgs = host => {
    const { host: destination, port } = parseSshTarget(host);
    const { configFile } = configOf(host);
    return [...(port ? ['-p', port] : []), ...(configFile ? ['-F', configFile] : []), '--', destination];
  };
  let egress = null;
  const tunnels = createEgressTunnels({
    sshArgsFor: sshTargetArgs,
    localPort: () => egress.port,
    ssh: process.env.ANTIGRAVITY_SSH_BIN || (process.platform === 'win32' ? 'ssh.exe' : 'ssh')
  });
  const stopTunnels = () => tunnels.stopAll();
  process.once('exit', stopTunnels);
  bus.onUnload('ssh-remote', () => {
    process.off('exit', stopTunnels);
    stopTunnels();
    egress?.close();
  });
  const prepareRemote = async host => {
    const prep = await installRemoteMax.prepare(host);
    if (prep.google === 0) {
      egress ||= await startEgressProxy();
      const fresh = !tunnels.active(host);
      tunnels.ensure(host);
      // ExitOnForwardFailure ends the tunnel at once if the port is taken; give it a moment to come up.
      if (fresh) await new Promise(resolve => setTimeout(resolve, 2500));
    }
    return prep;
  };
  const tabsStore = createSshTabsStore({ filePath: join(ctx.dataDir, 'ssh-tabs.json') });
  // The window the user is looking at changes mid-connection (source, then the new server window), so tell all of them.
  let currentProgress = null;
  const reportProgress = (host, stage) => {
    if (stage !== 'done') currentProgress = { host, stage };
    else if (currentProgress?.host === host) currentProgress = null;
    const call = `globalThis.__agySshTabsProgress?.(${JSON.stringify({ host, stage })})`;
    for (const { targetId } of ctx.hubWindows?.list() || []) void ctx.hubWindows.evalIn(targetId, call, { awaitPromise: false }).catch(() => {});
  };
  const servers = createServerStore({ filePath: join(ctx.dataDir, 'ssh-servers.json') });
  const relay = createWindowRelay({
    hubWindows: ctx.hubWindows,
    tabsStore,
    hiddenHosts: () => servers.get().hidden,
    validateDestination: validateSshDestination,
    home: ctx.home,
    userDataDir,
    syncRemote,
    checkRemoteStatus: host => installRemoteMax.status(host),
    prepareRemote,
    restartStaleServer: host => installRemoteMax.prepare(host, 'restart'),
    colab,
    wslHosts,
    onProgress: reportProgress
  });

  // Compute-unit balance for the Colab tabs, refreshed while a Colab window is open.
  let colabUsage = null;
  const refreshColabUsage = async () => {
    const status = await colab.status();
    colabUsage = status.signedIn ? { balance: status.balance, ratePerHour: status.ratePerHour, checkedAt: Date.now() } : null;
    return status;
  };
  const usageTimer = setInterval(() => {
    const open = (ctx.hubWindows?.list() || []).some(win => colab.isHost(win.sshHost || ''));
    if (open) void refreshColabUsage().then(() => relay.broadcastRefresh()).catch(() => {});
  }, 300000);
  usageTimer.unref?.();
  bus.onUnload('ssh-remote', () => clearInterval(usageTimer));

  // Closing a window leaves training running. Unknown activity blocks idle release.
  let colabSweepRunning = false;
  const colabTimer = setInterval(async () => {
    if (colabSweepRunning) return;
    colabSweepRunning = true;
    try {
      const previous = colab.describe().filter(host => host.running);
      if (previous.length && !previous.some(host => host.mounting)) {
        const active = await colab.syncSessions().catch(() => null);
        if (!active) return;
        if (active) {
          const known = new Set(colab.describe().filter(host => host.running).map(host => host.alias));
          const lost = previous.filter(host => !known.has(host.alias));
          const local = (ctx.hubWindows?.list() || []).find(win => !win.sshHost && win.sshKind !== 'ssh');
          if (lost.length && local) {
            const items = lost.map(({ alias, driveFolder }) => ({ alias, driveFolder }));
            void ctx.hubWindows.evalIn(local.targetId, `globalThis.__agyColabExpired?.(${JSON.stringify(items)})`, { awaitPromise: false }).catch(() => {});
          }
          if (lost.length) relay.broadcastRefresh();
        }
      }
      for (const host of colab.describe()) {
        if (host.running) colab.ensureKeepAlive(host.alias);
        else colab.dropKeepAlive(host.alias);
      }
      const released = await colab.sweep(relay.isInUse);
      if (released.length) relay.broadcastRefresh();
    } catch { /* A failed check must not stop a runtime. */ }
    finally { colabSweepRunning = false; }
  }, 60000);
  colabTimer.unref?.();
  bus.onUnload('ssh-remote', () => {
    clearInterval(colabTimer);
    for (const host of colab.describe()) colab.dropKeepAlive(host.alias);
  });

  // Keyed by window: a reconnect after an upgrade opens a new window and is checked again.
  const provisioned = new Set();
  bus.on('hubWindows.changed', 'ssh-remote', () => {
    relay.broadcastRefresh();
    for (const { sshHost, targetId } of ctx.hubWindows?.list() || []) {
      if (!sshHost || provisioned.has(targetId)) continue;
      provisioned.add(targetId);
      void relay.provision(sshHost, targetId).catch(error => {
        const message = String(error?.message || error).split('\n')[0];
        void ctx.hubWindows.evalIn(targetId, `globalThis.__agySshTabsUpgradeResult?.(${JSON.stringify({ scope: 'max', error: message })})`).catch(() => {});
      }).finally(() => offerSkills(sshHost, targetId).catch(() => {}));
    }
  });

  bus.registerRpc('ssh-remote', 'sshTabs.', async (request, rpcCtx) => {
    const callerHost = (await rpcCtx.resolveHost()) || '';
    const sourceTargetId = rpcCtx.clientId || '';

    if (request.method === 'sshTabs.list') {
      return { ...relay.snapshot(callerHost), progress: currentProgress, skillSyncs: [...activeSkillSyncs.values()], colabUsage };
    }
    if (request.method === 'sshTabs.switch') {
      return relay.switchTo({
        sourceTargetId,
        callerHost,
        targetHost: request.host || '',
        gpu: request.gpu
      });
    }
    if (request.method === 'sshTabs.close') {
      return relay.closeTab({
        sourceTargetId,
        callerHost,
        host: request.host || '',
        mode: request.mode || 'window',
        keepPinnedTab: request.keepPinnedTab === true
      });
    }
    if (request.method === 'sshTabs.pin') {
      return relay.pinTab(request.host || '', request.pinned !== false);
    }
    if (request.method === 'sshTabs.upgrade' || request.method === 'sshTabs.relogin' || request.method === 'sshTabs.checkVersion') {
      if (rpcCtx.sshKind === 'ssh' && (!callerHost || callerHost !== request.host)) throw Error('只能从本机窗口或该服务器自己的窗口操作');
      if (request.method === 'sshTabs.upgrade') return relay.upgrade(request.host, sourceTargetId, { scope: request.scope });
      if (request.method === 'sshTabs.checkVersion') return relay.checkVersion(request.host, { force: request.force === true });
      return relay.relogin(request.host);
    }
    if (request.method === 'sshTabs.ignoreAccount') {
      return relay.ignoreAccount(request.host || '', request.ignore !== false);
    }
    if (request.method === 'sshTabs.installWslSshd') {
      if (rpcCtx.sshKind === 'ssh') throw Error('请在本机窗口为 WSL 安装 openssh-server');
      const host = validateSshDestination(request.host || '');
      if (isUserConfigHost(host) || !wslHosts.isHost(host)) throw Error('该主机不是可自动配置的本地 WSL 发行版');
      reportProgress(host, 'wslInstall');
      try {
        const result = await wslHosts.installSshd(host);
        relay.broadcastRefresh();
        return result;
      } finally {
        reportProgress(host, 'done');
      }
    }
    throw new Error('不支持的顶栏服务器标签操作');
  });

  bus.registerRpc('ssh-remote', 'colab.', async (request, rpcCtx) => {
    const callerHost = rpcCtx.sshKind === 'ssh' ? (await rpcCtx.resolveHost()) || '' : '';
    // A Colab window may stop its own runtime; everything else is managed from the local window.
    const ownStop = request.method === 'colab.stop' && callerHost && callerHost === request.host;
    if (rpcCtx.sshKind === 'ssh' && request.method !== 'colab.status' && !ownStop) throw Error('只能在本机窗口管理 Colab');
    if (request.method === 'colab.status') return refreshColabUsage();
    if (request.method === 'colab.installCli') return colab.installCli();
    if (request.method === 'colab.loginStart') return colab.startLogin();
    if (request.method === 'colab.loginFinish') {
      const status = await colab.finishLogin(request.code);
      colabUsage = { balance: status.balance, ratePerHour: status.ratePerHour, checkedAt: Date.now() };
      return status;
    }
    if (request.method === 'colab.save') {
      const alias = String(request.alias || '').trim();
      if (!colab.isHost(alias) && listServers().some(row => row.host === alias)) throw Error('这个名称已被另一台 SSH 主机使用。');
      const saved = await colab.saveHost(request);
      relay.broadcastRefresh();
      return saved;
    }
    if (request.method === 'colab.mountContinue') {
      const host = validateSshDestination(request.host || '');
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      const result = await colab.mountContinue(host);
      relay.broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.stop') {
      const host = validateSshDestination(request.host || '');
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      // Reconnects are refused while stopping. The window closes only after Drive is confirmed written,
      // so a failed flush is reported in a window that is still open and the runtime is left as it was.
      const result = await colab.stop(host, {
        beforeRelease: () => relay.closeTab({ sourceTargetId: rpcCtx.clientId || '', callerHost, host, mode: 'window', keepPinnedTab: true })
      });
      void refreshColabUsage().catch(() => {});
      relay.broadcastRefresh();
      return result;
    }
    throw new Error('不支持的 Colab 操作');
  });

  // Every server this desktop knows: ~/.ssh/config, Antigravity's recent connections, plus local WSL distros on Windows.
  const listServers = ({ refreshWsl = false } = {}) => {
    const { hidden, notes, checks } = servers.get();
    const open = new Set((ctx.hubWindows?.list() || []).map(win => win.sshHost).filter(Boolean));
    const rows = new Map(listLocalSshConfigHosts({ home: ctx.home }).map(c => [c.alias, {
      host: c.alias,
      detail: `${c.user ? `${c.user}@` : ''}${c.host}${c.port !== 22 ? `:${c.port}` : ''}`,
      hostName: c.host,
      user: c.user,
      port: c.port,
      inConfig: true,
      // A ProxyCommand may start paid machines (Colab), so such servers are only checked when asked one by one.
      manualOnly: c.proxyCommand
    }]));
    for (const recent of readRecentAppSshHosts(userDataDir)) {
      if (!rows.has(recent.host)) rows.set(recent.host, { host: recent.host, detail: '', inConfig: false, manualOnly: Boolean(recent.configFile) });
    }
    for (const item of wslHosts.describe({ force: refreshWsl })) {
      if (rows.get(item.alias)?.inConfig) continue;
      rows.set(item.alias, {
        host: item.alias,
        detail: `WSL ${item.version} (${item.distro})`,
        inConfig: false,
        manualOnly: true,
        wsl: { distro: item.distro, version: item.version, running: item.running, isDefault: item.isDefault, prepared: item.prepared }
      });
    }
    return [...rows.values()].map(row => ({
      ...row, hidden: hidden.includes(row.host), note: notes[row.host] || '', open: open.has(row.host), check: checks[row.host] || null
    }));
  };
  const knownServer = host => {
    const clean = validateSshDestination(host);
    if (!listServers().some(row => row.host === clean)) throw Error('不认识这台服务器');
    return clean;
  };

  const skillSync = ctx.skillSync || createSkillSync({ sshArgsFor: sshTargetArgs, home: ctx.home });
  const activeSkillSyncs = new Map(); // host -> { host, phase, uploadedBytes, totalBytes, totalCount, names, startedAt }
  const broadcastSkillSync = payload => {
    const wins = ctx.hubWindows?.list() || [];
    const notifyTarget = (payload.phase === 'done' || payload.phase === 'error')
      ? (wins.find(w => !w.sshHost && w.sshKind !== 'ssh') || wins.find(w => w.sshHost === payload.host) || wins[0])?.targetId || ''
      : '';
    for (const { targetId } of wins) {
      const msg = notifyTarget ? { ...payload, notify: targetId === notifyTarget } : payload;
      void ctx.hubWindows.evalIn(targetId, `globalThis.__agySkillSyncProgress?.(${JSON.stringify(msg)})`, { awaitPromise: false }).catch(() => {});
    }
  };
  const offeredSkills = new Set(); // hosts already offered this session
  // After a server window opens: if it lacks some of this computer's skills, its strip offers to sync them.
  const offerSkills = async (host, targetId) => {
    if (offeredSkills.has(host) || servers.get().skillPromptOff.includes(host)) return;
    offeredSkills.add(host);
    const { skills } = await skillSync.status(host);
    const missing = skills.filter(skill => skill.state === 'missing').length;
    if (missing) await ctx.hubWindows.evalIn(targetId, `globalThis.__agySkillPrompt?.(${JSON.stringify({ host, missing, total: skills.length })})`, { awaitPromise: false });
  };

  bus.registerRpc('ssh-remote', 'sshSkills.', async (request, rpcCtx) => {
    const callerHost = (await rpcCtx.resolveHost()) || '';
    const host = knownServer(request.host);
    // A server window may only ask about itself; listing and copying this computer's skills happen in the local window.
    if (rpcCtx.sshKind === 'ssh' && callerHost !== host) throw Error('只能在本机窗口或该服务器自己的窗口操作');
    if (request.method === 'sshSkills.mute') {
      servers.muteSkillPrompt(host);
      return { ok: true };
    }
    if (request.method === 'sshSkills.openInLocal') {
      await relay.switchTo({ sourceTargetId: rpcCtx.clientId || '', callerHost, targetHost: '' });
      const local = (ctx.hubWindows?.list() || []).find(win => !win.sshHost && win.sshKind !== 'ssh');
      if (!local) throw Error('未找到本机窗口');
      await ctx.hubWindows.evalIn(local.targetId, `globalThis.__agyOpenSkillSync?.(${JSON.stringify(host)})`, { awaitPromise: false });
      return { ok: true };
    }
    if (rpcCtx.sshKind === 'ssh') throw Error('请在本机窗口同步 skill');
    if (request.method === 'sshSkills.status') return { ok: true, ...(await skillSync.status(host)), syncing: activeSkillSyncs.get(host) || null };
    if (request.method === 'sshSkills.sync') {
      if (activeSkillSyncs.has(host)) {
        return { ok: true, background: true, alreadyRunning: true, job: activeSkillSyncs.get(host) };
      }
      const names = Array.isArray(request.names) ? request.names.filter(name => typeof name === 'string').slice(0, 1000) : [];
      const startedAt = Date.now();
      const { chosen, totalBytes, totalCount, promise } = skillSync.start(host, names, {
        onProgress: ({ phase, uploadedBytes }) => {
          const cur = activeSkillSyncs.get(host);
          if (!cur) return;
          const next = { ...cur, phase, uploadedBytes };
          activeSkillSyncs.set(host, next);
          broadcastSkillSync(next);
        }
      });
      const initialJob = { host, phase: 'connecting', uploadedBytes: 0, totalBytes, totalCount, names: chosen, startedAt };
      activeSkillSyncs.set(host, initialJob);
      broadcastSkillSync(initialJob);
      if (request.background === false) {
        try {
          const { synced } = await promise;
          activeSkillSyncs.delete(host);
          broadcastSkillSync({ host, phase: 'done', synced, totalBytes, totalCount });
          return { ok: true, synced, ...(await skillSync.status(host)) };
        } catch (err) {
          activeSkillSyncs.delete(host);
          const message = String(err?.message || err).split('\n')[0];
          broadcastSkillSync({ host, phase: 'error', error: message, totalCount });
          throw err;
        }
      }
      void promise.then(({ synced }) => {
        activeSkillSyncs.delete(host);
        broadcastSkillSync({ host, phase: 'done', synced, totalBytes, totalCount });
      }, err => {
        activeSkillSyncs.delete(host);
        const message = String(err?.message || err).split('\n')[0];
        broadcastSkillSync({ host, phase: 'error', error: message, totalCount });
      });
      return { ok: true, background: true, job: initialJob };
    }
    throw Error('不支持的 skill 同步操作');
  });

  bus.registerRpc('ssh-remote', 'sshServers.', async (request, rpcCtx) => {
    if (rpcCtx.sshKind === 'ssh') throw Error('请在本机窗口管理服务器');
    if (request.method === 'sshServers.list') return { ok: true, servers: listServers({ refreshWsl: true }) };
    if (request.method === 'sshServers.check') {
      const host = knownServer(request.host);
      if (!isUserConfigHost(host) && wslHosts.isHost(host)) {
        try {
          const prepared = await wslHosts.prepareHost(host, { allowMissingSshd: true });
          if (prepared?.needsSshdInstall) {
            return {
              ok: true,
              check: {
                status: 'error',
                message: `WSL 发行版 ${prepared.needsSshdInstall.distro} 未安装 openssh-server`,
                wslSshdMissing: prepared.needsSshdInstall,
                at: Date.now()
              }
            };
          }
        } catch (err) {
          return {
            ok: true,
            check: {
              status: 'error',
              message: err?.message || String(err),
              ...(err?.wslSshd ? { wslSshdMissing: err.wslSshd } : {}),
              at: Date.now()
            }
          };
        }
      }
      const result = await installRemoteMax.probe(host).then(parseServerProbe, probeFailure);
      const check = { ...result, at: Date.now() };
      servers.saveCheck(host, check);
      return { ok: true, check };
    }
    if (request.method === 'sshServers.hide') {
      const hosts = (Array.isArray(request.hosts) ? request.hosts : []).filter(host => typeof host === 'string' && host.length <= 255).slice(0, 1000);
      servers.hide(hosts, request.hidden !== false);
      relay.broadcastRefresh();
      return { ok: true };
    }
    if (request.method === 'sshServers.note') {
      servers.note(knownServer(request.host), request.note);
      return { ok: true };
    }
    if (request.method === 'sshServers.edit') {
      const alias = knownServer(request.host);
      if (!listLocalSshConfigHosts({ home: ctx.home }).some(c => c.alias === alias)) throw Error('只有 ~/.ssh/config 里的服务器能改地址');
      const saved = saveHostToSshConfig({ alias, host: request.hostName, user: request.user, port: Number(request.port) || 0 });
      relay.broadcastRefresh();
      return saved;
    }
    throw Error('不支持的服务器管理操作');
  });

  // ssh.hostKey shows a new server's fingerprint first; ssh.installKey then sends the password only to that key.
  bus.registerRpc('ssh-remote', new Set(['ssh.hostKey', 'ssh.installKey']), async (request, rpcCtx) => {
    if (rpcCtx.sshKind === 'ssh') throw Error('只能在本机窗口配置免密登录');
    // The setting switches off recognising pasted commands; the add-server form is an explicit request.
    if (request.source !== 'form' && !ctx.settings.get().sshCommandPaste) throw new Error('SSH 命令识别已关闭');
    const user = String(request.user || '').trim();
    const host = String(request.host || '').trim();
    const port = Number(request.port) || 0;
    const destination = validateSshDestination(`${user ? `${user}@` : ''}${host}`);
    if (port && (!Number.isInteger(port) || port < 1 || port > 65535)) throw Error('无效的 SSH 端口');
    const proxyJump = String(request.proxyJump || '').trim();
    if (proxyJump && !isValidProxyJump(proxyJump)) throw Error('无效的 ProxyJump 参数');
    const targetArgs = [...(port ? ['-p', String(port)] : []), ...(proxyJump ? ['-J', proxyJump] : []), '--', destination];
    if (request.method === 'ssh.hostKey') return probeHostKey({ targetArgs });
    const hostKeyFingerprint = typeof request.hostKeyFingerprint === 'string' ? request.hostKeyFingerprint : '';
    const { identityFile } = await installSshKey({ targetArgs, password: request.password, hostKeyFingerprint, home: ctx.home });
    const saved = saveHostToSshConfig({ alias: request.alias, host, user, port, identityFile, proxyJump });
    relay.broadcastRefresh();
    return saved;
  });

  bus.registerRpc('ssh-remote', 'ssh.saveConfigHost', async (request, rpcCtx = {}) => {
    // ~/.ssh/config decides where every later connection goes, so only the local window may change it.
    if (rpcCtx.sshKind === 'ssh') throw Error('只能在本机窗口添加服务器');
    if (request.source !== 'form' && !ctx.settings.get().sshCommandPaste) throw new Error('SSH 命令识别已关闭');
    const saved = saveHostToSshConfig({
      alias: request.alias,
      host: request.host,
      user: request.user,
      port: request.port,
      identityFile: request.identityFile,
      proxyJump: request.proxyJump,
      forwardAgent: request.forwardAgent
    });
    relay.broadcastRefresh();
    return saved;
  });
}
