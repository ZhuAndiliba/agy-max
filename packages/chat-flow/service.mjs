import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createChatTreeStore, OUTSIDE_OF_PROJECT } from './conversation-tree-store.mjs';
import { compactDocumentBytes, createDocUploadStore, readValidatedLocalDocFile } from './doc-compactor.mjs';
import { createHdImagePasteStore } from './hd-image-paste-store.mjs';
import { createOversizedPasteStore } from './oversized-paste-store.mjs';

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(pathToFileURL(join(ctx.pluginRoot, 'lib', name)).href);
  const [
    { createGoalsStore, resolveConversationGoal, syncConversationGoal },
    { formatConversationMarkdown },
    { createPrismService },
    { readDatabase },
    proto,
    { purgeSavedCredentials }
  ] = await Promise.all([
    importCoreLib('goals.mjs'),
    importCoreLib('session-parser.mjs'),
    importCoreLib('prism-service.mjs'),
    importCoreLib('database.mjs'),
    importCoreLib('protobuf.mjs'),
    importCoreLib('ssh-uninstall-credentials.mjs')
  ]);

  const goals = createGoalsStore(ctx.dataDir);
  const chatTree = createChatTreeStore(ctx.dataDir, { appDir: ctx.appDir, proto });
  const docUploads = createDocUploadStore(ctx.dataDir);
  const hdImages = createHdImagePasteStore(ctx.dataDir);
  const oversizedPastes = createOversizedPasteStore(ctx.dataDir);
  const prism = createPrismService({
    settings: ctx.settings,
    dataDir: ctx.dataDir,
    workspaceOf: id => {
      const movedPid = chatTree.projectOverride(id);
      if (movedPid === OUTSIDE_OF_PROJECT) return '';
      return readDatabase(ctx.appDir, id)?.workspaceUri;
    }
  });

  // Custom AI providers were removed: drop their saved keys and index once; keep the index if a key can't be deleted.
  const legacyProvidersFile = join(ctx.dataDir, 'ai-providers.json');
  if (existsSync(legacyProvidersFile)) {
    try {
      const raw = JSON.parse(readFileSync(legacyProvidersFile, 'utf8').replace(/^\uFEFF/, ''));
      const list = Array.isArray(raw) ? raw : raw?.providers;
      const ids = (Array.isArray(list) ? list : []).filter(p => p?.keyInVault && typeof p.id === 'string' && p.id).map(p => p.id);
      const { failures } = await purgeSavedCredentials({ aiProviders: ids }, { secretsVault: ctx.vault || undefined, home: ctx.home });
      if (!failures.length) rmSync(legacyProvidersFile, { force: true });
    } catch { /* Retried on the next start; uninstall also cleans it. */ }
  }

  bus.onUnload('chat-flow', () => {
    docUploads.dispose();
    hdImages.dispose();
    oversizedPastes.dispose();
  });

  bus.on('state.enrich', 'chat-flow', (acc, { parsed, conversationId, execution, curSettings }) => {
    const goal = curSettings.goalBar
      ? syncConversationGoal(conversationId, parsed.transcriptGoal, goals, {
          turns: parsed.turns,
          executions: parsed.executions,
          execution
        })
      : null;
    return { ...acc, goal };
  });

  bus.registerRpc('chat-flow', 'goal.save', request => {
    if (!ctx.settings.get().goalBar) throw new Error('目标栏功能已关闭');
    const saved = goals.save(request.conversationId, {
      text: request.text,
      checklist: request.checklist,
      guardrails: request.guardrails,
      sourceStepIndex: request.sourceStepIndex,
      currentStepIndex: request.currentStepIndex,
      startedAtMs: request.startedAtMs
    });
    return { ok: true, goal: resolveConversationGoal(null, saved) };
  });

  bus.registerRpc('chat-flow', 'goal.setStatus', request => {
    if (!ctx.settings.get().goalBar) throw new Error('目标栏功能已关闭');
    const saved = goals.setStatus(request.conversationId, request.status, {
      fallbackText: request.text,
      sourceStepIndex: request.sourceStepIndex,
      currentStepIndex: request.currentStepIndex,
      startedAtMs: request.startedAtMs
    });
    return {
      ok: true,
      goal: resolveConversationGoal(request.hadNativeGoal ? { status: 'active', stepIndex: -1 } : null, saved)
    };
  });

  bus.registerRpc('chat-flow', 'sessions.markdown', async (request, rpcCtx) => {
    if (!ctx.settings.get().copySessionMarkdown) throw new Error('复制会话为 Markdown 功能已关闭');
    const sshHost = await rpcCtx.resolveHost();
    const mdParams = {
      conversationId: typeof request.conversationId === 'string' ? request.conversationId : '',
      upToTurn: request.upToTurn ?? null,
      title: typeof request.title === 'string' ? request.title.slice(0, 160) : '',
      language: ctx.settings.get().language || 'zh-CN'
    };
    return sshHost
      ? ctx.remote.markdown(sshHost, mdParams)
      : formatConversationMarkdown(mdParams.conversationId, mdParams);
  });

  bus.registerRpc('chat-flow', new Set(['diff.inline', 'chatFolders.get', 'chatFolders.save']), async (request, rpcCtx) => {
    const remoteWindow = request.method === 'diff.inline' && (Boolean(await rpcCtx.resolveHost()) || rpcCtx.sshKind === 'ssh');
    return prism.request(request, { remoteWindow });
  });

  bus.registerRpc('chat-flow', 'chatTree.get', () => chatTree.get());

  bus.registerRpc('chat-flow', 'chatTree.btwMeta', () => chatTree.btwMeta());

  bus.registerRpc('chat-flow', 'chatTree.moveProject', request => {
    if (!ctx.settings.get().conversationMove) throw new Error('灵活移动会话项目功能已关闭');
    return chatTree.moveProject(request.conversationId, request.projectId, {
      folderUri: typeof request.folderUri === 'string' ? request.folderUri : '',
      isRunning: Boolean(request.isRunning)
    });
  });

  bus.registerRpc('chat-flow', 'chatTree.setFolded', request => {
    if (!ctx.settings.get().btwSubtree) throw new Error('侧边对话子会话树功能已关闭');
    return chatTree.setFolded(request.parentConversationId, request.folded);
  });

  bus.registerRpc('chat-flow', 'chatTree.detachAside', request => {
    if (!ctx.settings.get().btwSubtree) throw new Error('侧边对话子会话树功能已关闭');
    return chatTree.detachAside(request.conversationId, request);
  });

  bus.registerRpc('chat-flow', 'chatTree.setAsideArchived', request => {
    return chatTree.setAsideArchived(request.conversationId, request.archived);
  });

  bus.registerRpc('chat-flow', 'chatTree.deleteAside', request => {
    return chatTree.deleteAside(request.conversationId, request.parentConversationId);
  });

  bus.registerRpc('chat-flow', 'chatTree.readMergeContext', request => {
    return chatTree.readMergeContext(request.conversationId, {
      maxChars: Number(request.maxChars) || 12000
    });
  });

  bus.registerRpc('chat-flow', new Set([
    'chatFlow.beginHdImage', 'chatFlow.appendHdImageChunk', 'chatFlow.saveHdImage', 'chatFlow.releaseHdImage'
  ]), async (request, rpcCtx) => {
    if (rpcCtx.sshKind === 'ssh' || (await rpcCtx.resolveHost?.())) {
      throw new Error('SSH 远端窗口暂不支持本地高清原图粘贴');
    }
    rpcCtx.clientSignal?.throwIfAborted();
    if (request.method === 'chatFlow.releaseHdImage') return hdImages.release(request, rpcCtx);
    const settings = ctx.settings.get();
    if (settings.enabled === false || settings.hdImagePaste !== true) throw new Error('高清原图无损粘贴功能已关闭');
    if (request.method === 'chatFlow.beginHdImage') return hdImages.begin(request, rpcCtx);
    if (request.method === 'chatFlow.appendHdImageChunk') return hdImages.append(request, rpcCtx);
    return hdImages.save(request, rpcCtx);
  });

  bus.registerRpc('chat-flow', new Set([
    'chatFlow.beginPasteText', 'chatFlow.appendPasteTextChunk', 'chatFlow.savePasteText', 'chatFlow.releasePasteText'
  ]), async (request, rpcCtx) => {
    if (rpcCtx.sshKind === 'ssh' || (await rpcCtx.resolveHost?.())) {
      throw new Error('SSH 窗口不支持保存本地粘贴文本');
    }
    rpcCtx.clientSignal?.throwIfAborted?.();
    if (request.method === 'chatFlow.releasePasteText') return oversizedPastes.release(request, rpcCtx);
    const settings = ctx.settings.get();
    if (settings.enabled === false || settings.longPasteMode === 'off') throw new Error('长文本粘贴已关闭');
    if (request.method === 'chatFlow.beginPasteText') return oversizedPastes.begin(request, rpcCtx);
    if (request.method === 'chatFlow.appendPasteTextChunk') return oversizedPastes.append(request, rpcCtx);
    return oversizedPastes.save(request, rpcCtx);
  });

  bus.registerRpc('chat-flow', new Set([
    'docCompact.beginUpload',
    'docCompact.appendChunk',
    'docCompact.abortUpload',
    'docCompact.ingest'
  ]), async (request, rpcCtx) => {
    const cur = ctx.settings.get();
    if (request.method === 'docCompact.abortUpload') {
      return docUploads.abort(request.uploadId);
    }
    if (cur.enabled === false || cur.docCompact === false) {
      return { ok: true, delivery: 'fallback_native', reason: 'disabled' };
    }
    if (request.method === 'docCompact.beginUpload') {
      return docUploads.begin({
        fileName: request.fileName,
        mimeType: request.mimeType,
        totalSize: request.totalSize
      });
    }
    if (request.method === 'docCompact.appendChunk') {
      return docUploads.append({
        uploadId: request.uploadId,
        offset: request.offset,
        base64: request.base64
      });
    }
    if (request.method === 'docCompact.ingest') {
      let bytes;
      let fileName = typeof request.fileName === 'string' ? request.fileName : 'document';
      let mimeType = typeof request.mimeType === 'string' ? request.mimeType : '';
      if (typeof request.filePath === 'string' && request.filePath.trim()) {
        const local = readValidatedLocalDocFile(request.filePath.trim());
        bytes = local.bytes;
        fileName = fileName || local.fileName;
      } else if (typeof request.uploadId === 'string' && request.uploadId.trim()) {
        const staged = docUploads.consume(request.uploadId.trim());
        bytes = staged.bytes;
        fileName = staged.fileName || fileName;
        mimeType = staged.mimeType || mimeType;
      } else if (typeof request.base64 === 'string' && request.base64.length) {
        bytes = Buffer.from(request.base64, 'base64');
      } else {
        throw new Error('缺少文档内容');
      }
      const isRemoteSsh = Boolean(request.isRemoteSsh || rpcCtx.sshKind === 'ssh' || (await rpcCtx.resolveHost?.()));
      return compactDocumentBytes({
        bytes,
        fileName,
        mimeType,
        conversationId: typeof request.conversationId === 'string' ? request.conversationId : '',
        home: ctx.home,
        dataDir: ctx.dataDir,
        inlineCharLimit: cur.docCompactInlineChars,
        isRemoteSsh
      });
    }
    throw new Error('不支持的操作');
  });
}
