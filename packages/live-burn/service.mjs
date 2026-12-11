import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MODULE_ID = 'live-burn';
const CID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const MAX_CONVERSATION_IDS = 8;
const MAX_EVENTS_PER_SESSION = 32;
const MAX_TIMELINE_ENTRIES = 2048;

function normalizeEmail(value) {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : '';
}

function fileStamp(filePath) {
  if (!filePath) return 'missing';
  try {
    const st = statSync(filePath);
    return `${st.mtimeMs}:${st.size}:${st.ctimeMs}:${st.ino || 0}`;
  } catch {
    return 'missing';
  }
}

function readAccountTimeline(filePath) {
  if (!filePath) return [];
  try {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const sorted = parsed
      .map(entry => ({ email: normalizeEmail(entry?.email), sinceMs: Number(entry?.sinceMs) }))
      .filter(entry => entry.email && Number.isFinite(entry.sinceMs) && entry.sinceMs >= 0)
      .sort((a, b) => a.sinceMs - b.sinceMs);
    const timeline = [];
    for (const entry of sorted) {
      if (!timeline.length || timeline[timeline.length - 1].email !== entry.email) {
        timeline.push(entry);
      }
    }
    return timeline.slice(-MAX_TIMELINE_ENTRIES);
  } catch {
    return [];
  }
}

function lookupEmailAt(timeline, timestampMs) {
  if (!Number.isFinite(timestampMs) || !timeline.length) return '';
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (timestampMs >= timeline[i].sinceMs) return timeline[i].email;
  }
  return '';
}

function sanitizeConversationIds(rawIds) {
  if (!Array.isArray(rawIds)) return [];
  const ids = [];
  const seen = new Set();
  for (const raw of rawIds) {
    if (typeof raw !== 'string' || !CID_RE.test(raw) || seen.has(raw)) continue;
    seen.add(raw);
    ids.push(raw);
    if (ids.length >= MAX_CONVERSATION_IDS) break;
  }
  return ids;
}

function eventBilledAtMs(event) {
  if (!Number.isFinite(event?.timestampMs)) return Number.POSITIVE_INFINITY;
  const dur = Number.isFinite(event?.durationMs) && event.durationMs > 0 ? event.durationMs : 0;
  return event.timestampMs + dur;
}

function selectLatestEvents(events, limit) {
  if (events.length <= limit) return events;
  const indexed = events.map((event, idx) => ({
    event,
    idx,
    ts: eventBilledAtMs(event)
  }));
  indexed.sort((a, b) => (b.ts - a.ts) || (b.idx - a.idx));
  return indexed
    .slice(0, limit)
    .sort((a, b) => (a.ts - b.ts) || (a.idx - b.idx))
    .map(item => item.event);
}

export async function registerModule(bus, ctx = {}) {
  const importCoreLib = name => import(pathToFileURL(join(ctx.pluginRoot, 'lib', name)).href);
  const [
    { databaseStamp, readDatabase },
    { requestEvents },
    { createPricingStore, estimateCost }
  ] = await Promise.all([
    importCoreLib('database.mjs'),
    importCoreLib('analytics.mjs'),
    importCoreLib('pricing.mjs')
  ]);

  const dataDir = typeof ctx.dataDir === 'string' && ctx.dataDir ? ctx.dataDir : '';
  const pricingPath = dataDir ? join(dataDir, 'pricing.json') : '';
  const timelinePath = dataDir ? join(dataDir, 'account-timeline.json') : '';

  let pricingStore = null;
  let pricingCache = null;
  let timelineCache = null;

  function getRates() {
    const stamp = fileStamp(pricingPath);
    if (pricingCache && pricingCache.stamp === stamp) return pricingCache.rates;
    if (!pricingStore) {
      const storeDir = dataDir || join(ctx.pluginRoot || '.', '__live_burn_readonly_defaults__');
      pricingStore = createPricingStore(storeDir, { fetcher: null });
    }
    const rates = pricingStore.get()?.rates || [];
    pricingCache = { stamp, rates };
    return rates;
  }

  function getTimeline() {
    const stamp = fileStamp(timelinePath);
    if (timelineCache && timelineCache.stamp === stamp) return timelineCache.entries;
    const entries = stamp === 'missing' ? [] : readAccountTimeline(timelinePath);
    timelineCache = { stamp, entries };
    return entries;
  }

  bus.registerRpc(MODULE_ID, 'liveBurn.sessionDelta', async (request, rpcCtx) => {
    if (rpcCtx?.sshKind === 'ssh' || Boolean(await rpcCtx?.resolveHost?.())) {
      return { ok: true, remoteSkipped: true, items: {}, locked: [] };
    }

    const ids = sanitizeConversationIds(request?.conversationIds);
    const items = {};
    const locked = [];
    if (!ids.length || !ctx.appDir) {
      return { ok: true, items, locked };
    }

    const clientStamps = request?.stamps && typeof request.stamps === 'object' ? request.stamps : null;
    const sinceMs = typeof request?.sinceMs === 'number' && Number.isFinite(request.sinceMs) ? request.sinceMs : null;

    let rates = null;
    let timeline = null;

    for (const cid of ids) {
      const dbPath = join(ctx.appDir, 'conversations', `${cid}.db`);
      const stamp = databaseStamp(dbPath);
      if (stamp === '|') {
        items[cid] = { unchanged: true, stamp: '' };
        continue;
      }
      if (clientStamps && typeof clientStamps[cid] === 'string' && clientStamps[cid] === stamp) {
        items[cid] = { unchanged: true, stamp };
        continue;
      }

      let unavailableReason = '';
      const db = readDatabase(ctx.appDir, cid, {
        force: true,
        onUnavailable: reason => { unavailableReason = String(reason || ''); }
      });
      if (db === null) {
        if (unavailableReason === 'missing') {
          items[cid] = { unchanged: true, stamp: '' };
        } else if (unavailableReason && unavailableReason !== 'sqlite-unavailable') {
          locked.push(cid);
        }
        continue;
      }

      const allEvents = requestEvents(db, cid);
      const filtered = sinceMs !== null
        ? allEvents.filter(r => r.timestampMs == null || eventBilledAtMs(r) >= sinceMs)
        : allEvents;
      const latest = selectLatestEvents(filtered, MAX_EVENTS_PER_SESSION);

      let requests = [];
      if (latest.length) {
        if (rates === null) rates = getRates();
        if (timeline === null) timeline = getTimeline();
        requests = latest.map(r => ({
          ...r,
          accountEmail: r?.accountEmail || lookupEmailAt(timeline, r?.timestampMs),
          costUsd: estimateCost(r, rates)
        }));
      }

      items[cid] = { stamp, requests };
    }

    return { ok: true, items, locked };
  });

  bus.onUnload(MODULE_ID, () => {
    pricingCache = null;
    pricingStore = null;
    timelineCache = null;
  });
}
