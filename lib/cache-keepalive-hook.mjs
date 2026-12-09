import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const KEEPALIVE_COMMAND_WAKEUP_SECONDS = 210;
export const DEFAULT_KEEPALIVE_MIN_TOKENS = 150_000;
export const KEEPALIVE_MIN_STEP_IDX = 60;
export const LARGE_INLINE_LOG_TOKENS = 8_000;

function expandHome(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return join(homedir(), s.slice(2));
  return resolve(s);
}

function defaultStatSize(filePath) {
  try {
    return statSync(filePath).size;
  } catch {
    return -1;
  }
}

export function readTranscriptLatestTokens(filePath) {
  let fd = -1;
  try {
    const size = statSync(filePath).size;
    if (size <= 0) return -1;
    const readLen = Math.min(size, 65_536);
    const buf = Buffer.alloc(readLen);
    fd = openSync(filePath, 'r');
    const n = readSync(fd, buf, 0, readLen, size - readLen);
    if (n <= 0) return -1;
    const lines = buf.subarray(0, n).toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line || line[0] !== '{') continue;
      let parsed;
      try { parsed = JSON.parse(line); } catch { continue; }
      if (parsed?.type === 'CHECKPOINT') return 0;
      if (parsed?.type === 'PLANNER_RESPONSE') {
        const total = (Number(parsed.input_tokens) || 0) + (Number(parsed.cache_read_tokens) || 0);
        if (total > 0) return total;
      }
    }
    return -1;
  } catch {
    return -1;
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch {} }
  }
}

export function isLargeConversationPayload(
  payload = {},
  { minTokens = DEFAULT_KEEPALIVE_MIN_TOKENS, statSize = defaultStatSize, readLatestTokens = readTranscriptLatestTokens } = {}
) {
  const resolvedMin = Number.isFinite(Number(minTokens)) && Number(minTokens) > 0
    ? Math.round(Number(minTokens))
    : DEFAULT_KEEPALIVE_MIN_TOKENS;
  const minBytesFallback = Math.max(25_000, Math.round(resolvedMin * 2));
  const candidates = [];
  const txPath = expandHome(payload?.transcriptPath);
  if (txPath) candidates.push(txPath);
  const artDir = expandHome(payload?.artifactDirectoryPath);
  if (artDir) candidates.push(join(artDir, '.system_generated', 'logs', 'transcript.jsonl'));

  for (const p of candidates) {
    if (typeof readLatestTokens === 'function') {
      const latestTokens = readLatestTokens(p);
      if (latestTokens >= 0) return latestTokens >= resolvedMin;
    }
    const size = statSize(p);
    if (size >= 0) return size >= minBytesFallback;
  }
  return Number.isInteger(payload?.stepIdx) && payload.stepIdx >= KEEPALIVE_MIN_STEP_IDX;
}

export function evaluateCacheKeepAliveHook(
  payload = {},
  { settings = null, statSize = defaultStatSize, readLatestTokens = readTranscriptLatestTokens } = {}
) {
  const event = String(payload?.hookEventName || 'PreToolUse').trim();
  if (event && event !== 'PreToolUse') return {};
  if (!settings || settings.enabled === false || settings.cacheKeepAlive !== true) {
    return { decision: 'allow' };
  }
  const toolName = String(payload?.toolCall?.name || '').trim();
  if (toolName !== 'run_command') {
    return { decision: 'allow' };
  }
  const args = payload?.toolCall?.args && typeof payload.toolCall.args === 'object' ? payload.toolCall.args : {};
  if (args.IsDaemon === true) {
    return { decision: 'allow' };
  }
  const curTimeout = Number(args.NotificationTimeoutSeconds);
  if (Number.isFinite(curTimeout) && curTimeout > 0 && curTimeout <= KEEPALIVE_COMMAND_WAKEUP_SECONDS) {
    return { decision: 'allow' };
  }
  const minTokens = Number(settings.cacheKeepAliveMinTokens) > 0
    ? Number(settings.cacheKeepAliveMinTokens)
    : DEFAULT_KEEPALIVE_MIN_TOKENS;
  if (!isLargeConversationPayload(payload, { minTokens, statSize, readLatestTokens })) {
    return { decision: 'allow' };
  }
  return {
    decision: 'allow',
    overwrite: { NotificationTimeoutSeconds: KEEPALIVE_COMMAND_WAKEUP_SECONDS }
  };
}

export function inspectTranscriptTurnBoundary(filePath, { largeLogTokens = LARGE_INLINE_LOG_TOKENS } = {}) {
  let fd = -1;
  try {
    const size = statSync(filePath).size;
    if (size <= 0) return { turnAligned: true, anchorStepIndex: null, maxUserTokens: 0, oversizedUserLog: false };
    const readLen = Math.min(size, 131_072);
    const buf = Buffer.alloc(readLen);
    fd = openSync(filePath, 'r');
    const n = readSync(fd, buf, 0, readLen, size - readLen);
    if (n <= 0) return { turnAligned: true, anchorStepIndex: null, maxUserTokens: 0, oversizedUserLog: false };
    const lines = buf.subarray(0, n).toString('utf8').split('\n');
    let tailStep = null;
    let anchorStepIndex = null;
    let maxUserTokens = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line || line[0] !== '{') continue;
      let parsed;
      try { parsed = JSON.parse(line); } catch { continue; }
      if (!parsed || typeof parsed !== 'object') continue;
      if (!tailStep) tailStep = parsed;
      if (parsed.type === 'USER_INPUT') {
        if (anchorStepIndex === null && Number.isInteger(parsed.step_index)) {
          anchorStepIndex = parsed.step_index;
        }
        const rawText = typeof parsed.content === 'string'
          ? parsed.content
          : (typeof parsed.user_response === 'string' ? parsed.user_response : '');
        const estTok = Number(parsed.tokens) > 0 ? Number(parsed.tokens) : Math.ceil(rawText.length / 4);
        if (estTok > maxUserTokens) maxUserTokens = estTok;
      }
    }
    const tailType = String(tailStep?.type || '');
    const tailToolCalls = Array.isArray(tailStep?.tool_calls) ? tailStep.tool_calls.length : 0;
    const turnAligned = !tailType
      || tailType === 'CHECKPOINT'
      || (tailType === 'PLANNER_RESPONSE' && tailToolCalls === 0);
    const threshold = Number.isFinite(Number(largeLogTokens)) && Number(largeLogTokens) > 0
      ? Math.round(Number(largeLogTokens))
      : LARGE_INLINE_LOG_TOKENS;
    return {
      turnAligned,
      anchorStepIndex,
      maxUserTokens,
      oversizedUserLog: maxUserTokens > threshold
    };
  } catch {
    return { turnAligned: true, anchorStepIndex: null, maxUserTokens: 0, oversizedUserLog: false };
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch {} }
  }
}
