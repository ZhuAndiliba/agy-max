import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(pathToFileURL(join(ctx.pluginRoot, 'lib', name)).href);
  const [
    { createPriorityStore },
    { isValidConversationId, searchTranscripts },
    { readGitFileDiff, readGitStatus },
    { createWorkspaceExplorer },
    { readDatabase },
    { copyLocalFile, openInExternalEditor, openLocalFile, readLocalFileForAttach, resolveVerifiedLocalFilePath },
    { resolveRemotePosixPath },
    { checkClientVersion, inspectMcp, listHiddenConversations, setMcpServerEnabled },
    { listSystemProcesses }
  ] = await Promise.all([
    importCoreLib('priority.mjs'),
    importCoreLib('transcript-search.mjs'),
    importCoreLib('git-status.mjs'),
    importCoreLib('workspace-explorer.mjs'),
    importCoreLib('database.mjs'),
    importCoreLib('launcher.mjs'),
    importCoreLib('ssh-remote.mjs'),
    importCoreLib('diagnostics.mjs'),
    importCoreLib('memory-booster.mjs')
  ]);

  const priorityScopeFor = sshHost => sshHost ? `ssh:${sshHost}` : 'local';
  // An SSH window whose server is not known yet must never fall back to this computer's files.
  const hostOf = async rpcCtx => {
    const sshHost = await rpcCtx.resolveHost();
    if (rpcCtx.sshKind === 'ssh' && !sshHost) throw new Error('SSH 远端主机解析中，请稍候重试');
    return sshHost;
  };
  const priority = createPriorityStore(ctx.dataDir);
  const explorer = createWorkspaceExplorer({ dataDir: ctx.dataDir, appDir: ctx.appDir });
  // In an SSH window the tree reads the server's disk through the remote worker; URIs there are the server's own paths.
  const remoteUri = uri => (typeof uri === 'string' && uri.trim() && !/^file:\/\//i.test(uri.trim()) ? resolveRemotePosixPath(uri) : uri);
  const remoteWorkspace = (sshHost, op, args) => ctx.remote.workspace(sshHost, op, args);

  bus.on('priority.initialState', 'workspace-nav', (_cur, { sshHost }) =>
    priority.get(priorityScopeFor(sshHost))
  );

  bus.registerRpc('workspace-nav', 'priority.get', async (_request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    return priority.get(priorityScopeFor(sshHost));
  });

  bus.registerRpc('workspace-nav', 'priority.save', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    return priority.save(priorityScopeFor(sshHost), { open: request.open, entries: request.entries });
  });

  bus.registerRpc('workspace-nav', 'sessions.search', async (request, rpcCtx) => {
    if (!ctx.settings.get().sessionSearch) throw new Error('会话搜索已关闭');
    const sshHost = await hostOf(rpcCtx);
    const searchParams = {
      query: typeof request.query === 'string' ? request.query : '',
      scope: request.scope,
      conversationIds: Array.isArray(request.conversationIds) ? request.conversationIds : undefined,
      excludeIds: Array.isArray(request.excludeIds) ? request.excludeIds : undefined,
      maxResults: request.maxResults
    };
    return sshHost
      ? ctx.remote.search(sshHost, searchParams)
      : searchTranscripts(searchParams.query, searchParams);
  });

  bus.registerRpc('workspace-nav', 'file.open', async (request, rpcCtx) => {
    if (!ctx.settings.get().fileContextMenu && request.source !== 'file-tree') throw new Error('文件右键菜单已关闭');
    if (await hostOf(rpcCtx)) throw new Error('SSH 远端文件暂不支持在本地直接打开，请使用“复制路径”');
    return openLocalFile(request.uri, { action: 'open' });
  });

  bus.registerRpc('workspace-nav', 'file.openEditor', async (request, rpcCtx) => {
    const current = ctx.settings.get();
    if (!current.fileContextMenu && request.source !== 'git' && request.source !== 'file-tree') throw new Error('文件右键菜单已关闭');
    if (await hostOf(rpcCtx)) throw new Error('SSH 远端文件暂不支持在本地编辑器直接打开，请使用“复制路径”');
    return openInExternalEditor(request.uri, {
      preferred: current.externalEditor || 'auto',
      line: request.line ?? null,
      column: request.column ?? null
    });
  });

  bus.registerRpc('workspace-nav', 'file.reveal', async (request, rpcCtx) => {
    if (!ctx.settings.get().fileContextMenu) throw new Error('文件右键菜单已关闭');
    if (await hostOf(rpcCtx)) throw new Error('SSH 远端文件暂不支持在本地直接打开，请使用“复制路径”');
    return openLocalFile(request.uri, { action: 'reveal' });
  });

  bus.registerRpc('workspace-nav', 'file.copy', async (request, rpcCtx) => {
    if (!ctx.settings.get().fileContextMenu) throw new Error('文件右键菜单已关闭');
    if (await hostOf(rpcCtx)) throw new Error('SSH 远端文件暂不支持在本地直接打开，请使用“复制路径”');
    return copyLocalFile(request.uri);
  });

  bus.registerRpc('workspace-nav', 'file.path', async (request, rpcCtx) => {
    if (!ctx.settings.get().fileContextMenu) throw new Error('文件右键菜单已关闭');
    const sshHost = await hostOf(rpcCtx);
    return { ok: true, path: sshHost ? resolveRemotePosixPath(request.uri) : await resolveVerifiedLocalFilePath(request.uri) };
  });

  const downloads = new Map(); // progressId -> { controller, clientId } while a download runs
  bus.registerRpc('workspace-nav', 'file.downloadCancel', async (request, rpcCtx) => {
    const active = downloads.get(String(request.progressId || ''));
    // Only the window that started a download may stop it.
    if (active && active.clientId === rpcCtx.clientId) active.controller.abort();
    return { ok: true, cancelled: Boolean(active) };
  });

  bus.registerRpc('workspace-nav', 'file.download', async (request, rpcCtx) => {
    if (!ctx.settings.get().fileContextMenu && request.source !== 'file-tree') throw new Error('文件右键菜单已关闭');
    const sshHost = await hostOf(rpcCtx);
    if (!sshHost) throw new Error('只有 SSH 窗口里的服务器文件需要下载');
    // Progress goes back to the window that asked, keyed by its own id for the download.
    const progressId = typeof request.progressId === 'string' ? request.progressId.slice(0, 40) : '';
    const onProgress = progressId && rpcCtx.clientId && ctx.hubWindows?.evalIn
      ? ({ received, total }) => void ctx.hubWindows.evalIn(rpcCtx.clientId,
        `globalThis.__agyDownloadProgress?.(${JSON.stringify({ id: progressId, received, total })})`, { awaitPromise: false }).catch(() => {})
      : undefined;
    const controller = new AbortController();
    if (progressId) downloads.set(progressId, { controller, clientId: rpcCtx.clientId });
    try {
      return await ctx.remote.download(sshHost, resolveRemotePosixPath(request.uri), { isDirectory: Boolean(request.isDirectory), onProgress, signal: controller.signal });
    } finally {
      if (progressId) downloads.delete(progressId);
    }
  });

  bus.registerRpc('workspace-nav', 'file.attach', async (request, rpcCtx) => {
    if (!ctx.settings.get().fileContextMenu && request.source !== 'git' && request.source !== 'file-tree') throw new Error('文件右键菜单已关闭');
    const sshHost = await hostOf(rpcCtx);
    if (sshHost) {
      const remotePath = resolveRemotePosixPath(request.uri);
      const cleanUri = String(request.uri || '').trim();
      const name = remotePath.split('/').filter(Boolean).pop() || remotePath;
      return { ok: true, mode: 'mention', kind: request.isDirectory ? 'directory' : 'file', uri: cleanUri, path: remotePath, name, isDirectory: Boolean(request.isDirectory) };
    }
    return readLocalFileForAttach(request.uri);
  });

  function gitWorkspaceUri({ workspaceUri, conversationId }) {
    const uri = typeof workspaceUri === 'string' ? workspaceUri.trim() : '';
    if (uri || !isValidConversationId(conversationId)) return uri;
    return readDatabase(ctx.appDir, conversationId)?.workspaceUri || '';
  }

  bus.registerRpc('workspace-nav', 'git.status', async (request, rpcCtx) => {
    if (!ctx.settings.get().gitStatusPill) return { ok: true, isRepo: false };
    if (await hostOf(rpcCtx)) return { ok: true, isRepo: false, sshUnsupported: true };
    const wsUri = gitWorkspaceUri(request);
    return wsUri ? readGitStatus(wsUri, { force: request.force === true }) : { ok: true, isRepo: false };
  });

  bus.registerRpc('workspace-nav', 'git.diff', async (request, rpcCtx) => {
    if (!ctx.settings.get().gitStatusPill) throw new Error('Git 状态胶囊已关闭');
    if (await hostOf(rpcCtx)) throw new Error('SSH 远端窗口暂不支持本地 Git 差异预览');
    const wsUri = gitWorkspaceUri(request);
    return readGitFileDiff(wsUri, request.path, { status: request.status || '' });
  });

  bus.registerRpc('workspace-nav', 'workspace.recent', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    if (sshHost) {
      const clientWorkspaces = (Array.isArray(request.clientWorkspaces) ? request.clientWorkspaces : []).slice(0, 30)
        .map(item => ({ ...(item && typeof item === 'object' ? item : {}), uri: remoteUri(item?.uri || item?.path || item) }));
      return { ok: true, sshRemote: true, workspaces: await remoteWorkspace(sshHost, 'recent', { clientWorkspaces }) };
    }
    return { ok: true, workspaces: explorer.recentWorkspaces({ clientWorkspaces: request.clientWorkspaces }) };
  });

  bus.registerRpc('workspace-nav', 'workspace.mount', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    if (sshHost) return remoteWorkspace(sshHost, 'mount', remoteUri(request.uri));
    return explorer.mountWorkspace(request.uri);
  });

  bus.registerRpc('workspace-nav', 'workspace.listDir', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    if (sshHost) return remoteWorkspace(sshHost, 'listDir', { rootUri: remoteUri(request.rootUri), relPath: request.relPath });
    return explorer.listDir({ rootUri: request.rootUri, relPath: request.relPath });
  });

  bus.registerRpc('workspace-nav', 'workspace.searchFiles', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    if (sshHost) return remoteWorkspace(sshHost, 'searchFiles', { rootUri: remoteUri(request.rootUri), query: request.query, limit: request.limit });
    return explorer.searchFiles({ rootUri: request.rootUri, query: request.query, limit: request.limit });
  });

  bus.registerRpc('workspace-nav', 'workspace.readFile', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    if (sshHost) return remoteWorkspace(sshHost, 'readFile', { rootUri: remoteUri(request.rootUri), fileUri: remoteUri(request.fileUri) });
    return explorer.readFilePreview({ rootUri: request.rootUri, fileUri: request.fileUri });
  });

  bus.registerRpc('workspace-nav', 'workspace.writeFile', async (request, rpcCtx) => {
    const sshHost = await hostOf(rpcCtx);
    const edit = { content: request.content, expectedMtimeMs: request.expectedMtimeMs, overwrite: request.overwrite === true };
    if (sshHost) return remoteWorkspace(sshHost, 'writeFile', { rootUri: remoteUri(request.rootUri), fileUri: remoteUri(request.fileUri), ...edit });
    return explorer.writeTextFile({ rootUri: request.rootUri, fileUri: request.fileUri, ...edit });
  });

  // Diagnostics read this computer's Antigravity data, so an SSH window gets an explicit "remote" answer.
  const localOnly = async rpcCtx => !(await rpcCtx.resolveHost()) && rpcCtx.sshKind !== 'ssh';

  bus.registerRpc('workspace-nav', 'diagnostics.hiddenSessions', async (request, rpcCtx) => {
    if (!await localOnly(rpcCtx)) return { remote: true, sessions: [] };
    const knownIds = Array.isArray(request.knownIds) ? request.knownIds.slice(0, 20000) : [];
    return { sessions: listHiddenConversations(ctx.appDir, knownIds) };
  });

  const syncWindowMcp = async (rpcCtx, refresh = false, serverName = '') => {
    const windows = ctx.hubWindows?.list?.() || [];
    const targetId = rpcCtx?.clientId || windows.find(w => !w.sshHost && w.sshKind !== 'ssh')?.targetId || '';
    if (!targetId || typeof ctx.hubWindows?.evalIn !== 'function') return null;
    try {
      const res = await ctx.hubWindows.evalIn(
        targetId,
        `globalThis.__agyNativeAdapter?.syncMcpServers?.(${Boolean(refresh)}, ${JSON.stringify(String(serverName))})`,
        { awaitPromise: true, timeout: refresh ? 22000 : 6000 }
      );
      return Array.isArray(res) ? res : null;
    } catch {
      return null;
    }
  };

  bus.registerRpc('workspace-nav', 'diagnostics.mcp', async (_request, rpcCtx) => {
    if (!await localOnly(rpcCtx)) return { remote: true, configs: [], servers: [] };
    const [processes, liveStates] = await Promise.all([
      listSystemProcesses().catch(() => []),
      syncWindowMcp(rpcCtx, false)
    ]);
    return inspectMcp({ configDir: join(dirname(ctx.appDir), 'config'), appDir: ctx.appDir, processes, liveStates });
  });

  bus.registerRpc('workspace-nav', 'diagnostics.toggleMcp', async (request, rpcCtx) => {
    if (!await localOnly(rpcCtx)) throw new Error('SSH 远端窗口不支持修改本机 MCP 配置，请在本机窗口操作');
    const configDir = join(dirname(ctx.appDir), 'config');
    const plugin = typeof request.plugin === 'string' ? request.plugin.trim() : '';
    const name = typeof request.name === 'string' ? request.name.trim() : '';
    const scope = typeof request.scope === 'string' ? request.scope.trim() : '';
    setMcpServerEnabled({ configDir, appDir: ctx.appDir, plugin, name, scope, enabled: request.enabled });
    // The client names plugin servers <plugin>_<name>, as in its tool cache.
    const liveStates = await syncWindowMcp(rpcCtx, true, plugin ? `${plugin}_${name}` : name);
    let processes = await listSystemProcesses().catch(() => []);
    let snapshot = inspectMcp({ configDir, appDir: ctx.appDir, processes, liveStates });
    if (request.enabled === false && liveStates) {
      for (let i = 0; i < 4; i++) {
        const row = snapshot.servers.find(s => s.plugin === plugin && s.name === name && (!scope || s.scope === scope));
        if (!row || row.status !== 'disabled-running') break;
        await new Promise(resolve => setTimeout(resolve, 150));
        processes = await listSystemProcesses().catch(() => []);
        snapshot = inspectMcp({ configDir, appDir: ctx.appDir, processes, liveStates });
      }
    }
    return snapshot;
  });

  bus.registerRpc('workspace-nav', 'diagnostics.clientVersion', async (request, rpcCtx) => {
    if (!await localOnly(rpcCtx)) return { remote: true };
    if (request.auto && !ctx.settings.get().upgradeGuard) return { disabled: true };
    const version = typeof request.version === 'string' && /^\d+(\.\d+){1,3}$/.test(request.version) ? request.version : '';
    return checkClientVersion({ appDir: ctx.appDir, dataDir: ctx.dataDir, version });
  });

  bus.registerRpc('workspace-nav', 'workspace.pickFolder', async (_request, rpcCtx) => {
    if (await hostOf(rpcCtx)) throw new Error('SSH 远端窗口不能打开本机的文件夹选择器，请从最近的工作区里选择');
    return explorer.pickFolder();
  });
}
