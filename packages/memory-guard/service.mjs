import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const AUTO_CONSOLE_CLEAN_INTERVAL_MS = 5 * 60 * 1000;
const CONSOLE_CLEAN_COOLDOWN_MS = 30_000;
const BOOST_COOLDOWN_MS = 25_000;
const DETAILS_SAMPLE_AGE_MS = 15_000;
const INDICATOR_SAMPLE_AGE_MS = 60_000;
const MANUAL_SAMPLE_AGE_MS = 1_000;

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(pathToFileURL(join(ctx.pluginRoot, 'lib', name)).href);
  const [
    { collectMemoryResources, collectMemorySnapshot, restartLanguageServerSafely, runSafeMemoryBoost, setLsCooldownFile },
    { isRemoteSshEnvironment }
  ] = await Promise.all([
    importCoreLib('memory-booster.mjs'),
    importCoreLib('launcher.mjs')
  ]);
  if (ctx.dataDir) setLsCooldownFile(join(ctx.dataDir, 'memory-guard-ls-restart.txt'));

  let resources, sampling, generation = 0, lastBoostAtMs = 0, lastConsoleCleanAtMs = 0;
  function invalidateSnapshot() {
    generation++;
    resources = undefined;
    sampling = undefined;
  }
  function sample(maxAgeMs) {
    if (sampling) return sampling;
    if (resources && Date.now() - resources.updatedAtMs < maxAgeMs) return resources;
    const sampleGeneration = generation;
    const pending = collectMemoryResources({ appDir: ctx.appDir }).then(result => {
      if (generation === sampleGeneration) resources = result;
      return result;
    }).finally(() => { if (sampling === pending) sampling = undefined; });
    sampling = pending;
    return pending;
  }

  bus.registerRpc('memory-guard', 'memory.snapshot', async (request, rpcCtx) => {
    const activeConversationId = typeof request?.conversationId === 'string' ? request.conversationId.trim() : '';
    const maxAgeMs = request?.force === true ? MANUAL_SAMPLE_AGE_MS
      : request?.details === true ? DETAILS_SAMPLE_AGE_MS : INDICATOR_SAMPLE_AGE_MS;
    return collectMemorySnapshot({
      resources: await sample(maxAgeMs),
      activeConversationId,
      isRemoteSsh: rpcCtx?.sshKind === 'ssh' || isRemoteSshEnvironment()
    });
  });

  bus.registerRpc('memory-guard', 'memory.boost', async (request, rpcCtx) => {
    const activeConversationId = typeof request?.conversationId === 'string' ? request.conversationId.trim() : '';
    const isRemoteSsh = rpcCtx?.sshKind === 'ssh' || isRemoteSshEnvironment();
    const nowMs = Date.now();
    if (
      request?.force !== true
      && nowMs - lastBoostAtMs < BOOST_COOLDOWN_MS
      && resources
      && (resources.analyzed?.orphans?.length || 0) === 0
    ) {
      const snap = await collectMemorySnapshot({
        resources,
        activeConversationId,
        isRemoteSsh,
        now: nowMs
      });
      return {
        ok: true,
        cooldownSkipped: true,
        sampledDeltaMb: 0,
        killedOrphansCount: 0,
        killedOrphansMb: 0,
        checkpointedWalCount: 0,
        reclaimedWalDiskMb: 0,
        consoleClearedCount: 0,
        gcWindowCount: 0,
        beforeTotalMb: snap.totalMb,
        afterTotalMb: snap.totalMb,
        snapshot: snap
      };
    }

    const isBusy = Boolean(request?.isBusy) || (await ctx.localLanguageServerBusy?.()) === true;
    const boostGeneration = ++generation;
    let latestResources;
    const result = await runSafeMemoryBoost({
      appDir: ctx.appDir,
      activeConversationId,
      isRemoteSsh,
      isBusy,
      onResourcesSampled: sampled => { latestResources = sampled; },
      // Bounded data caches and SQLite WALs stay untouched: opening WALs grows sidecar RSS and busts DB stamps.
      onDiscardCaches: async () => {
        const t = Date.now();
        let consoleCleared = 0;
        if (t - lastConsoleCleanAtMs >= CONSOLE_CLEAN_COOLDOWN_MS) {
          consoleCleared = await ctx.discardConsoleEntries?.() || 0;
          lastConsoleCleanAtMs = Date.now();
        }
        const gcWindows = await ctx.collectGarbage?.() || 0;
        return { consoleCleared, gcWindows };
      }
    });
    if (generation === boostGeneration && latestResources) {
      resources = latestResources;
      sampling = undefined;
    } else {
      invalidateSnapshot();
    }
    if (!result.skippedBusy) lastBoostAtMs = Date.now();
    return result;
  });

  let restarting = false;
  bus.registerRpc('memory-guard', 'memory.restartLs', async (request, rpcCtx) => {
    if (restarting) throw new Error('语言管家正在重启，请稍候');
    restarting = true;
    try {
      const result = await restartLanguageServerSafely({
        isBusy: Boolean(request?.isBusy),
        isRemoteSsh: rpcCtx?.sshKind === 'ssh' || isRemoteSshEnvironment(),
        checkActivity: async () => {
          const busy = await ctx.localLanguageServerBusy?.();
          return rpcCtx?.clientSignal?.aborted ? null : busy;
        }
      });
      invalidateSnapshot();
      return result;
    } finally {
      restarting = false;
    }
  });

  const consoleTimer = setInterval(() => {
    try {
      const cur = ctx.settings?.get?.();
      if (cur && cur.enabled !== false && cur.memoryAutoCleanConsole !== false) {
        lastConsoleCleanAtMs = Date.now();
        void ctx.discardConsoleEntries?.()?.catch?.(() => {});
      }
    } catch {}
  }, AUTO_CONSOLE_CLEAN_INTERVAL_MS);
  consoleTimer.unref?.();

  bus.onUnload('memory-guard', () => {
    clearInterval(consoleTimer);
  });
}
