import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PET_BOT_DEFAULTS, PET_BOT_KEYS } from './settings.mjs';
import {
  DEFAULT_PET_NAME,
  addLaterItem,
  appendPetChat,
  appendTimeline,
  ensurePetWorkspace,
  listLaterItems,
  markLaterDone,
  quoteCommandArg,
  readPetChat,
  readPetProfile,
  resolvePetWorkspaceDir,
  toPosixPath,
  updatePetMemory
} from './workspace-init.mjs';
import { createBotPacer, isQuietHours, matchWatchRule, parseWatchRules } from './pacer.mjs';
import { MCP_TOOLS, compactWindowsListPayload, handleJsonRpcMessage } from './mcp-server.mjs';
import { handleHookPayload, isOwnSystemGeneratedPath, isPathInsideWorkspace, isProtectedWorkspaceSubpath } from './hook-runner.mjs';

const PKG_DIR = dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_PATH = join(PKG_DIR, 'mcp-server.mjs');
const HOOK_RUNNER_PATH = join(PKG_DIR, 'hook-runner.mjs');

function makeTempDir(prefix = 'pet-core-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function startMockBridge(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    let rawBody = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { rawBody += chunk; });
    req.on('end', async () => {
      let body = null;
      if (rawBody) {
        try { body = JSON.parse(rawBody); } catch { body = rawBody; }
      }
      const urlObj = new URL(req.url, 'http://127.0.0.1');
      const record = {
        method: req.method,
        path: urlObj.pathname,
        query: Object.fromEntries(urlObj.searchParams.entries()),
        auth: req.headers.authorization || '',
        body
      };
      requests.push(record);
      try {
        await handler(record, res);
      } catch (error) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
    });
  });

  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise(resolveClose => server.close(resolveClose))
  };
}

function runHookProcess(args, stdinPayload) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [HOOK_RUNNER_PATH, ...args], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', rejectRun);
    child.on('close', (code, signal) => {
      resolveRun({ code, signal, stdout, stderr });
    });
    const raw = typeof stdinPayload === 'string' ? stdinPayload : JSON.stringify(stdinPayload);
    child.stdin.end(raw);
  });
}

test('module.json and settings.mjs follow agy-max optional-pack contract', () => {
  const manifest = JSON.parse(readFileSync(join(PKG_DIR, 'module.json'), 'utf8'));
  assert.equal(manifest.id, 'pet-bot');
  assert.equal(manifest.version, '1.5.1');
  assert.equal(manifest.coreRange, '>=1.5.1');
  assert.equal(manifest.defaultInstalled, false);
  assert.equal(manifest.category, 'optional-pack');
  assert.equal(manifest.serverEntry, './service.mjs');
  assert.equal(manifest.settingsSchema, './settings.mjs');
  assert.deepEqual(manifest.clientScripts, ['pet-bot.js']);
  assert.deepEqual(manifest.dataFiles, ['pet-bridge.json', 'pet-workspace']);
  for (const lang of ['zh-CN', 'zh-TW', 'en']) {
    assert.ok(typeof manifest.displayName[lang] === 'string' && manifest.displayName[lang].length > 0);
    assert.ok(typeof manifest.description[lang] === 'string' && manifest.description[lang].length > 0);
  }

  assert.equal(Object.isFrozen(PET_BOT_DEFAULTS), true);
  assert.equal(Object.isFrozen(PET_BOT_KEYS), true);
  assert.deepEqual(PET_BOT_DEFAULTS, {
    petBotEnabled: false,
    petVisible: true,
    petScale: 1,
    petWorkspaceDir: '',
    petModel: 'flash',
    petNotifyMode: 'card',
    petQuietFrom: '23:00',
    petQuietTo: '08:00',
    petMaxProactivePerDay: 8,
    petAllowAllOps: true
  });
  assert.deepEqual([...PET_BOT_KEYS], Object.keys(PET_BOT_DEFAULTS));
});

test('workspace-init creates portable workspace, uses forward slashes, and preserves user files on re-init', () => {
  const root = makeTempDir('pet-ws space ');
  try {
    const dataDir = join(root, 'plugin data');
    const customWs = resolvePetWorkspaceDir(dataDir, '');
    assert.equal(customWs, resolve(dataDir, 'pet-workspace'));
    assert.equal(resolvePetWorkspaceDir(dataDir, '~/my-pet'), resolve(homedir(), 'my-pet'));

    const bridgeInfo1 = join(dataDir, 'pet-bridge.json');
    const res1 = ensurePetWorkspace({
      workspaceDir: customWs,
      dataDir,
      bridgeInfoPath: bridgeInfo1,
      petName: '糯米'
    });

    assert.equal(res1.workspaceDir, customWs);
    assert.equal(existsSync(join(customWs, '.git', 'HEAD')), true);
    assert.equal(readFileSync(join(customWs, '.git', 'HEAD'), 'utf8').trim(), 'ref: refs/heads/main');
    assert.equal(existsSync(join(customWs, 'timeline')), true);

    const agentsMd = readFileSync(join(customWs, 'AGENTS.md'), 'utf8');
    assert.ok(agentsMd.includes('@[bot](BOT.md)'));
    assert.ok(agentsMd.includes('@[soul](SOUL.md)'));
    assert.ok(agentsMd.includes('@[style](STYLE.md)'));
    assert.ok(agentsMd.includes('@[self](SELF.md)'));
    assert.ok(agentsMd.includes('@[memory](MEMORY.md)'));
    assert.equal(existsSync(join(customWs, 'SOUL.md')), true);
    assert.equal(existsSync(join(customWs, 'SELF.md')), true);
    assert.ok(readFileSync(join(customWs, 'SOUL.md'), 'utf8').includes('12356'));
    assert.ok(readFileSync(join(customWs, 'SELF.md'), 'utf8').includes('Now:'));
    for (const tool of MCP_TOOLS) {
      assert.ok(agentsMd.includes(tool.name), `AGENTS.md should reference tool ${tool.name}`);
    }

    for (const skill of ['memory-keeper', 'workspace-overseer', 'pet-emote']) {
      const skillText = readFileSync(join(customWs, '.agents', 'skills', skill, 'SKILL.md'), 'utf8');
      assert.match(skillText, new RegExp(`^---\\r?\\nname: ${skill}\\r?\\ndescription:`, 'm'));
    }

    const pluginJson = JSON.parse(readFileSync(join(customWs, '.agents', 'plugins', 'pet', 'plugin.json'), 'utf8'));
    assert.equal(pluginJson.name, 'pet');

    const mcpConfig = JSON.parse(readFileSync(join(customWs, '.agents', 'plugins', 'pet', 'mcp_config.json'), 'utf8'));
    assert.ok(mcpConfig.mcpServers.bridge, 'MCP server key must be "bridge" inside plugin "pet"');
    assert.equal(mcpConfig.mcpServers.bridge.command, 'node');
    assert.equal(mcpConfig.mcpServers.bridge.args.length, 3);
    for (const arg of mcpConfig.mcpServers.bridge.args) {
      assert.equal(arg.includes('\\'), false, `mcp_config arg must use forward slashes: ${arg}`);
    }
    assert.equal(mcpConfig.mcpServers.bridge.args[1], toPosixPath(bridgeInfo1));
    assert.equal(mcpConfig.mcpServers.bridge.args[2], toPosixPath(customWs));

    const hooksRaw = readFileSync(join(customWs, '.agents', 'hooks.json'), 'utf8');
    const hooksJson = JSON.parse(hooksRaw);
    const petHooks = hooksJson['pet-bot'];
    assert.equal(petHooks.enabled, true);
    assert.equal(Array.isArray(petHooks.SessionStart), true);
    assert.equal(Array.isArray(petHooks.PreInvocation), true);
    assert.equal(Array.isArray(petHooks.Stop), true);
    assert.equal(Array.isArray(petHooks.PreToolUse), true);
    assert.ok(typeof petHooks.PreToolUse[0].matcher === 'string');
    assert.ok(petHooks.PreToolUse[0].matcher.includes('mcp_pet_bridge_.*'));
    assert.ok(petHooks.PreToolUse[0].matcher.includes('pet_bridge_.*'));
    assert.equal(Array.isArray(petHooks.PreToolUse[0].hooks), true);
    assert.equal(petHooks.SessionStart[0].command.includes('\\'), false, 'hooks command must use forward slashes');
    assert.ok(petHooks.SessionStart[0].command.includes(toPosixPath(bridgeInfo1)));

    // Verify SELF_DIR wins over a stale <dataDir>/modules/pet-bot copy in dev mode.
    const staleModDir = join(dataDir, 'modules', 'pet-bot');
    mkdirSync(staleModDir, { recursive: true });
    writeFileSync(join(staleModDir, 'hook-runner.mjs'), '// stale\n', 'utf8');
    writeFileSync(join(staleModDir, 'mcp-server.mjs'), '// stale\n', 'utf8');
    const resSelf = ensurePetWorkspace({
      workspaceDir: customWs,
      dataDir,
      bridgeInfoPath: bridgeInfo1
    });
    assert.equal(resSelf.hookRunnerPath, toPosixPath(HOOK_RUNNER_PATH));
    assert.equal(resSelf.mcpServerPath, toPosixPath(MCP_SERVER_PATH));

    // Verify quoteCommandArg rejects unsafe Windows cmd chars and escapes POSIX meta chars.
    assert.equal(quoteCommandArg('C:\\Users\\Alice Smith\\pet-bot\\hook.mjs', 'win32'), '"C:/Users/Alice Smith/pet-bot/hook.mjs"');
    assert.throws(() => quoteCommandArg('C:\\Users\\bad"quote\\hook.mjs', 'win32'), /unsafe Windows shell/i);
    assert.throws(() => quoteCommandArg('C:\\Users\\%TEMP%\\hook.mjs', 'win32'), /unsafe Windows shell/i);
    assert.throws(() => quoteCommandArg('/tmp/bad\npath', 'linux'), /illegal control/i);
    assert.equal(quoteCommandArg('/Users/$HOME/`id`/hook.mjs', 'darwin'), '"/Users/\\$HOME/\\`id\\`/hook.mjs"');

    // User customizes all editable persona/workspace files.
    const edits = {
      'BOT.md': '# CustomBot\n- 名字：小团子\n',
      'SOUL.md': '# Custom Soul\nStay playful.\n',
      'STYLE.md': '# Custom Style\nAlways be ultra crisp.\n',
      'SELF.md': 'Now: Taking a nap.\n',
      'MEMORY.md': '# Memory\n\n## Preferences\n- User edited fact\n',
      'LATER.md': '# Later\n\n- [ ] [L-user01] User edited reminder\n',
      'WATCH.md': '# Watch\n- project:alpha any -> ignore\n'
    };
    for (const [file, content] of Object.entries(edits)) {
      writeFileSync(join(customWs, file), content, 'utf8');
    }

    // Re-run with a new bridgeInfoPath: user files MUST stay untouched, runtime configs MUST refresh!
    const bridgeInfo2 = join(root, 'moved-bridge', 'pet-bridge.json');
    const res2 = ensurePetWorkspace({
      workspaceDir: customWs,
      dataDir,
      bridgeInfoPath: bridgeInfo2
    });
    assert.deepEqual(res2.createdFiles, []);
    for (const [file, content] of Object.entries(edits)) {
      assert.equal(readFileSync(join(customWs, file), 'utf8'), content, `${file} must not be overwritten`);
    }
    const refreshedMcp = JSON.parse(readFileSync(join(customWs, '.agents', 'plugins', 'pet', 'mcp_config.json'), 'utf8'));
    assert.equal(refreshedMcp.mcpServers.bridge.args[1], toPosixPath(bridgeInfo2));
    const refreshedHooks = JSON.parse(readFileSync(join(customWs, '.agents', 'hooks.json'), 'utf8'));
    assert.ok(refreshedHooks['pet-bot'].SessionStart[0].command.includes(toPosixPath(bridgeInfo2)));

    const profile = readPetProfile(customWs);
    assert.equal(profile.name, '小团子');
    assert.equal(profile.soul, edits['SOUL.md']);
    assert.equal(profile.self, edits['SELF.md']);
    assert.equal(profile.laterItems.length, 1);
    assert.equal(profile.laterItems[0].id, 'L-user01');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('workspace-init defaults to 旺财 BaoCode soul/persona and auto-upgrades untouched legacy defaults', () => {
  const root = makeTempDir('pet-wangcai-');
  try {
    // 1. Fresh workspace defaults to 旺财 with BaoCode-derived BOT/SOUL/STYLE/SELF templates.
    const freshWs = join(root, 'fresh-ws');
    const bridgeInfo = join(root, 'pet-bridge.json');
    assert.equal(DEFAULT_PET_NAME, '旺财');
    ensurePetWorkspace({ workspaceDir: freshWs, bridgeInfoPath: bridgeInfo });
    const freshProfile = readPetProfile(freshWs);
    assert.equal(freshProfile.name, '旺财');
    assert.match(freshProfile.bot, /^---\r?\nname: 旺财/m);
    assert.ok(freshProfile.bot.includes('桌面小狗'));
    assert.ok(freshProfile.soul.includes('不可动摇的底线'));
    assert.ok(freshProfile.soul.includes('灵魂与个性'));
    assert.ok(freshProfile.style.includes('像熟人发微信'));
    assert.ok(freshProfile.self.includes('Now:'));

    // Quoted YAML front matter name parses cleanly too.
    writeFileSync(join(freshWs, 'BOT.md'), '---\nname: "旺财Pro"\n---\n\n# 旺财Pro\n', 'utf8');
    assert.equal(readPetProfile(freshWs).name, '旺财Pro');

    // 2. Untouched legacy default workspace (# Antigravity Pet + legacy STYLE.md + legacy AGENTS.md) auto-upgrades cleanly.
    const legacyWs = join(root, 'legacy-ws');
    mkdirSync(legacyWs, { recursive: true });
    writeFileSync(join(legacyWs, 'BOT.md'), [
      '# Antigravity Pet',
      '',
      '- Name: Antigravity Pet',
      '- Role: Personal Antigravity desktop companion & multi-window coordinator',
      '',
      '## Core Purpose',
      '- Help the user monitor and coordinate Antigravity sessions across local, SSH, WSL, and Colab windows.',
      '- Remember durable preferences and ongoing projects in `MEMORY.md`, and track follow-ups in `LATER.md`.',
      '- Express live state through the 3D desktop pet (`pet_emote`) and alert gently via `pet_notify` only when valuable.',
      '',
      '## Boundaries',
      '- Never fabricate window states or tool results; check `windows_list` or `conversation_read` when unsure.',
      '- Never store passwords, API keys, or private tokens in `MEMORY.md`, `LATER.md`, or `timeline/`.',
      '- Respect quiet hours and `WATCH.md` rules; keep notifications concise and actionable.',
      ''
    ].join('\n'), 'utf8');
    writeFileSync(join(legacyWs, 'STYLE.md'), [
      '# Communication Style',
      '',
      '- Match the user language automatically (Chinese or English).',
      '- Be warm, concise, and direct — lead with the answer or status.',
      '- Avoid filler greetings or repetitive summaries.',
      '- Keep 3D pet speech bubbles short (<= 40 characters) so they stay crisp above the avatar.',
      '- Use `pet_emote` naturally: `thinking` while inspecting, `working` while dispatching, `happy` on completion, `alert` on failures.',
      ''
    ].join('\n'), 'utf8');
    writeFileSync(join(legacyWs, 'MEMORY.md'), '# Memory\n\n## Preferences\n- Keep my existing memory\n', 'utf8');

    const upgraded = ensurePetWorkspace({ workspaceDir: legacyWs, bridgeInfoPath: bridgeInfo });
    assert.ok(upgraded.refreshedFiles.includes('BOT.md'));
    assert.ok(upgraded.refreshedFiles.includes('STYLE.md'));
    assert.ok(upgraded.createdFiles.includes('SOUL.md'));
    assert.ok(upgraded.createdFiles.includes('SELF.md'));
    const upgradedProfile = readPetProfile(legacyWs);
    assert.equal(upgradedProfile.name, '旺财');
    assert.ok(upgradedProfile.soul.includes('旺财'));
    assert.ok(upgradedProfile.memory.includes('Keep my existing memory'), 'User MEMORY.md must stay intact during upgrade');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('workspace memory, timeline, chat, and later CRUD operations work reliably', () => {
  const root = makeTempDir('pet-crud-');
  try {
    ensurePetWorkspace({ workspaceDir: root, bridgeInfoPath: join(root, 'pet-bridge.json') });

    // Memory append + dedupe + custom section + remove + replace.
    const a1 = updatePetMemory(root, { action: 'append', text: 'Prefers dark mode', section: 'Preferences' });
    assert.equal(a1.ok, true);
    assert.equal(a1.changed, true);
    const aDup = updatePetMemory(root, { action: 'append', text: 'Prefers dark mode', section: 'Preferences' });
    assert.equal(aDup.ok, true);
    assert.equal(aDup.changed, false);

    const a2 = updatePetMemory(root, { action: 'append', text: 'GPU server is gpu-1', section: 'Infra' });
    assert.equal(a2.ok, true);
    assert.ok(a2.memory.includes('## Infra'));
    assert.ok(a2.memory.includes('- GPU server is gpu-1'));

    const rm = updatePetMemory(root, { action: 'remove', text: 'Prefers dark mode' });
    assert.equal(rm.ok, true);
    assert.equal(rm.changed, true);
    assert.equal(rm.memory.includes('Prefers dark mode'), false);

    const repSec = updatePetMemory(root, { action: 'replace', section: 'Preferences', text: '- Concise answers' });
    assert.equal(repSec.ok, true);
    assert.ok(repSec.memory.includes('- Concise answers'));
    assert.ok(repSec.memory.includes('GPU server is gpu-1'));

    // Timeline append.
    const t1 = appendTimeline(root, {
      who: 'pet',
      text: 'Checked build\non gpu-1',
      place: 'ssh:gpu-1',
      ts: new Date(2026, 11, 11, 14, 5, 9).getTime()
    });
    assert.equal(t1.ok, true);
    assert.equal(t1.date, '2026-12-11');
    const tlContent = readFileSync(t1.file, 'utf8');
    assert.ok(tlContent.includes('# Timeline 2026-12-11'));
    assert.ok(tlContent.includes('- [14:05:09] **pet** (ssh:gpu-1): Checked build on gpu-1'));

    // Chat append + read with limit + corrupted line resilience.
    appendPetChat(root, { role: 'user', text: 'hello 1', ts: 1000 });
    appendPetChat(root, { role: 'assistant', text: 'hi 2', mood: 'happy', ts: 2000 });
    appendPetChat(root, { role: 'user', text: 'status 3', host: 'local', ts: 3000 });
    writeFileSync(
      join(root, 'timeline', 'chat.jsonl'),
      readFileSync(join(root, 'timeline', 'chat.jsonl'), 'utf8') + '{broken-json\n',
      'utf8'
    );
    const allChat = readPetChat(root, 10);
    assert.equal(allChat.length, 3);
    assert.equal(allChat[1].mood, 'happy');
    const lastTwo = readPetChat(root, 2);
    assert.deepEqual(lastTwo.map(m => m.text), ['hi 2', 'status 3']);

    // Later add, list, markDone, missing ID.
    const item1 = addLaterItem(root, {
      title: 'Check GPU job',
      text: 'Verify epoch 10 loss',
      due: '2026-12-12',
      host: 'gpu-1',
      cascadeId: 'cid-99'
    });
    const item2 = addLaterItem(root, 'Review PR #42');
    assert.ok(item1.id.startsWith('L-'));
    const listed = listLaterItems(root);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].done, false);
    assert.equal(listed[0].due, '2026-12-12');
    assert.equal(listed[0].host, 'gpu-1');
    assert.equal(listed[0].cascadeId, 'cid-99');
    assert.equal(listed[1].text, 'Review PR #42');

    const doneRes = markLaterDone(root, item1.id);
    assert.equal(doneRes.ok, true);
    assert.equal(doneRes.found, true);
    assert.equal(doneRes.item.done, true);
    assert.ok(doneRes.item.doneAt);

    const listedAfter = listLaterItems(root);
    assert.equal(listedAfter[0].done, true);
    assert.equal(listedAfter[1].done, false);

    // Manually written user checkbox without an explicit [L-xxx] ID.
    writeFileSync(join(root, 'LATER.md'), readFileSync(join(root, 'LATER.md'), 'utf8') + '- [ ] Manual reminder (v2)\n', 'utf8');
    const withManual = listLaterItems(root);
    const manualItem = withManual.find(it => it.text === 'Manual reminder (v2)');
    assert.ok(manualItem);
    assert.equal(manualItem.done, false);
    const manualDone = markLaterDone(root, manualItem.id);
    assert.equal(manualDone.ok, true);
    assert.equal(manualDone.item.done, true);

    const missing = markLaterDone(root, 'L-does-not-exist');
    assert.equal(missing.ok, false);
    assert.equal(missing.found, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('pacer parses WATCH.md rules, evaluates filters in order, enforces quiet hours and rate limits, and gathers 90s batches', () => {
  const watchMd = `
# Watch Rules
<!-- comment -->
\`\`\`
waiting -> ignore
\`\`\`
- project:secret-* any -> ignore # muted repo
- host:gpu-1 failed -> tell
- chat:cid-vip running -> notify
- waiting -> tell
- failed -> notify
- done project:agy-max -> notify
- any -> ignore
`;
  const rules = parseWatchRules(watchMd);
  assert.equal(rules.length, 7);
  assert.equal(matchWatchRule(rules, { type: 'waiting', project: 'secret-lab' }).action, 'ignore');
  assert.equal(matchWatchRule(rules, { type: 'failed', host: 'gpu-1', project: 'ml' }).action, 'tell');
  assert.equal(matchWatchRule(rules, { status: 'running', cascadeId: 'cid-vip' }).action, 'notify');
  assert.equal(matchWatchRule(rules, { type: 'waiting', host: 'local' }).action, 'tell');
  assert.equal(matchWatchRule(rules, { type: 'done', project: 'agy-max' }).action, 'notify');
  assert.equal(matchWatchRule(rules, { type: 'done', project: 'other' }).action, 'ignore');

  // Quiet hours spanning midnight: 23:00 -> 08:00.
  assert.equal(isQuietHours(new Date(2026, 11, 11, 22, 59), '23:00', '08:00'), false);
  assert.equal(isQuietHours(new Date(2026, 11, 11, 23, 0), '23:00', '08:00'), true);
  assert.equal(isQuietHours(new Date(2026, 11, 12, 3, 30), '23:00', '08:00'), true);
  assert.equal(isQuietHours(new Date(2026, 11, 12, 7, 59), '23:00', '08:00'), true);
  assert.equal(isQuietHours(new Date(2026, 11, 12, 8, 0), '23:00', '08:00'), false);

  // Daytime quiet hours: 13:00 -> 14:30.
  assert.equal(isQuietHours(new Date(2026, 11, 11, 12, 59), '13:00', '14:30'), false);
  assert.equal(isQuietHours(new Date(2026, 11, 11, 13, 15), '13:00', '14:30'), true);
  assert.equal(isQuietHours(new Date(2026, 11, 11, 14, 30), '13:00', '14:30'), false);

  // BotPacer 90s event gathering + rate limiting + day rollover.
  let nowMs = new Date(2026, 11, 11, 10, 0, 0).getTime();
  const pacer = createBotPacer({
    gatherMs: 90_000,
    maxPerDay: 2,
    quietFrom: '23:00',
    quietTo: '08:00',
    clock: () => nowMs
  });

  const p1 = pacer.push({ type: 'waiting', host: 'local', cascadeId: 'c1' });
  assert.equal(p1.pendingCount, 1);
  assert.equal(p1.dueAt, nowMs + 90_000);

  nowMs += 30_000;
  pacer.push({ type: 'done', host: 'gpu-1', cascadeId: 'c2' });
  assert.deepEqual(pacer.flushDue(nowMs), []);

  nowMs += 59_999;
  assert.deepEqual(pacer.flushDue(nowMs), []);

  nowMs += 1; // Exactly 90s after first event.
  const flushed = pacer.flushDue(nowMs);
  assert.equal(flushed.length, 2);
  assert.equal(flushed[0].cascadeId, 'c1');
  assert.equal(flushed[1].cascadeId, 'c2');
  assert.deepEqual(pacer.flushDue(nowMs + 1000), []);

  // Clear pending queue.
  pacer.push({ type: 'failed', host: 'local' });
  assert.equal(pacer.snapshot(nowMs).pendingCount, 1);
  pacer.clear();
  assert.equal(pacer.snapshot(nowMs).pendingCount, 0);

  // Rate limit + quiet hours + next-day reset.
  assert.equal(pacer.canProactive(nowMs), true);
  pacer.recordProactive(nowMs);
  assert.equal(pacer.canProactive(nowMs), true);
  pacer.recordProactive(nowMs);
  assert.equal(pacer.canProactive(nowMs), false);
  assert.equal(pacer.snapshot(nowMs).remainingToday, 0);

  const quietNight = new Date(2026, 11, 12, 1, 0, 0).getTime();
  assert.equal(pacer.canProactive(quietNight), false);
  assert.equal(pacer.snapshot(quietNight).quiet, true);

  const nextMorning = new Date(2026, 11, 12, 9, 0, 0).getTime();
  assert.equal(pacer.canProactive(nextMorning), true);
  assert.equal(pacer.snapshot(nextMorning).proactiveToday, 0);
});

test('mcp-server.mjs completes stdio handshake, calls all 11 bridge tools dynamically, and exits cleanly on stdin close', async () => {
  const root = makeTempDir('pet-mcp-');
  let activeToken = 'tok-initial-123';
  const bridge = await startMockBridge((req, res) => {
    if (req.auth !== `Bearer ${activeToken}`) {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      ok: true,
      echo: { method: req.method, path: req.path, query: req.query, body: req.body }
    }));
  });

  try {
    const bridgeInfoPath = join(root, 'pet-bridge.json');
    writeFileSync(bridgeInfoPath, JSON.stringify({ url: bridge.url, token: activeToken }), 'utf8');

    const child = spawn(process.execPath, [MCP_SERVER_PATH, bridgeInfoPath, root], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const lines = [];
    let buffer = '';
    const waiters = [];
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        const parsed = JSON.parse(line);
        if (waiters.length) waiters.shift()(parsed);
        else lines.push(parsed);
      }
    });

    const nextReply = (timeoutMs = 5000) => new Promise((resolveReply, rejectReply) => {
      if (lines.length) {
        resolveReply(lines.shift());
        return;
      }
      const timer = setTimeout(() => rejectReply(new Error('Timed out waiting for MCP stdout reply')), timeoutMs);
      waiters.push(msg => {
        clearTimeout(timer);
        resolveReply(msg);
      });
    });

    const send = msg => child.stdin.write(`${JSON.stringify(msg)}\n`);

    // 1. server/discover -> {}
    send({ jsonrpc: '2.0', id: 1, method: 'server/discover' });
    const discoverRes = await nextReply();
    assert.deepEqual(discoverRes, { jsonrpc: '2.0', id: 1, result: {} });

    // 2. initialize
    send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    const initRes = await nextReply();
    assert.equal(initRes.id, 2);
    assert.equal(initRes.result.protocolVersion, '2025-03-26');
    assert.equal(initRes.result.serverInfo.name, 'pet-bridge');

    // 3. notifications/initialized (must produce NO reply)
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    // 4. tools/list -> 11 tools
    send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const listRes = await nextReply();
    assert.equal(listRes.id, 3);
    assert.equal(listRes.result.tools.length, 11);
    assert.deepEqual(listRes.result.tools.map(t => t.name), [
      'pet_emote',
      'pet_notify',
      'pet_memory_update',
      'pet_later_add',
      'windows_list',
      'window_focus',
      'project_create',
      'conversation_create',
      'conversation_send',
      'conversation_cancel',
      'conversation_read'
    ]);
    const winListTool = listRes.result.tools.find(t => t.name === 'windows_list');
    assert.equal('includeClosed' in (winListTool?.inputSchema?.properties || {}), false);

    // 5. Call every single tool and verify bridge routing & auth.
    const toolCases = [
      ['pet_emote', { mood: 'happy', bubble: 'Done!' }, 'POST', '/api/pet/emote'],
      ['pet_notify', { title: 'Build done', body: 'All green', host: 'local' }, 'POST', '/api/pet/notify'],
      ['pet_memory_update', { action: 'append', text: 'Uses pnpm', section: 'Preferences' }, 'POST', '/api/pet/memory'],
      ['pet_later_add', { text: 'Deploy v2', due: '2026-12-15' }, 'POST', '/api/pet/later'],
      ['windows_list', {}, 'GET', '/api/windows'],
      ['window_focus', { host: 'gpu-1', cascadeId: 'c-1' }, 'POST', '/api/windows/focus'],
      ['project_create', { name: 'demo', folderPath: '/tmp/demo' }, 'POST', '/api/projects/create'],
      ['conversation_create', { projectId: 'p1', title: 'Audit', prompt: 'Check tests' }, 'POST', '/api/conversations/create'],
      ['conversation_send', { cascadeId: 'c-1', text: 'Continue' }, 'POST', '/api/conversations/send'],
      ['conversation_cancel', { cascadeId: 'c-1' }, 'POST', '/api/conversations/cancel'],
      ['conversation_read', { cascadeId: 'c-1', limit: 5, host: 'local' }, 'GET', '/api/conversations/read']
    ];

    let reqId = 10;
    for (const [name, args, expectedMethod, expectedPath] of toolCases) {
      const id = reqId++;
      send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
      const res = await nextReply();
      assert.equal(res.id, id);
      assert.equal(res.result.isError, false, `${name} should succeed`);
      const payload = JSON.parse(res.result.content[0].text);
      assert.equal(payload.echo.method, expectedMethod);
      assert.equal(payload.echo.path, expectedPath);
      if (name === 'conversation_read') {
        assert.equal(payload.echo.query.cascadeId, 'c-1');
        assert.equal(payload.echo.query.limit, '5');
      }
    }

    // 6. Dynamic token rotation in pet-bridge.json without restarting MCP server.
    activeToken = 'tok-rotated-999';
    writeFileSync(bridgeInfoPath, JSON.stringify({ url: bridge.url, token: activeToken }), 'utf8');
    send({ jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'windows_list', arguments: {} } });
    const rotatedRes = await nextReply();
    assert.equal(rotatedRes.id, 50);
    assert.equal(rotatedRes.result.isError, false);

    // 7. Unknown tool returns JSON-RPC -32602.
    send({ jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'not_a_real_tool', arguments: {} } });
    const unknownRes = await nextReply();
    assert.equal(unknownRes.id, 51);
    assert.equal(unknownRes.error.code, -32602);

    // 8. Non-loopback URL in bridgeInfoPath is rejected (SSRF protection).
    const badBridgePath = join(root, 'bad-bridge.json');
    writeFileSync(badBridgePath, JSON.stringify({ url: 'https://evil.example.com', token: 'x' }), 'utf8');
    const ssrfRes = await handleJsonRpcMessage(
      { jsonrpc: '2.0', id: 52, method: 'tools/call', params: { name: 'windows_list', arguments: {} } },
      { bridgeInfoPath: badBridgePath }
    );
    assert.equal(ssrfRes.result.isError, true);
    assert.match(ssrfRes.result.content[0].text, /loopback/i);

    // 9. Clean exit on stdin close (zero hanging process / zero Windows dir lock).
    const exitPromise = new Promise((resolveExit, rejectExit) => {
      const timer = setTimeout(() => rejectExit(new Error('MCP server did not exit on stdin close')), 3000);
      child.on('exit', (code, signal) => {
        clearTimeout(timer);
        resolveExit({ code, signal });
      });
    });
    child.stdin.end();
    const { code } = await exitPromise;
    assert.equal(code, 0);
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('hook-runner.mjs fulfills protojson contracts for SessionStart, PreInvocation, PreToolUse, Stop, and fails open', async () => {
  const root = makeTempDir('pet-hook-');
  const wsDir = join(root, 'pet-workspace');
  const outsideDir = join(root, 'outside');
  mkdirSync(outsideDir, { recursive: true });
  ensurePetWorkspace({ workspaceDir: wsDir, bridgeInfoPath: join(root, 'pet-bridge.json'), petName: 'Kiko' });
  addLaterItem(wsDir, 'Follow up tests');

  const token = 'hook-secret-token';
  const bridge = await startMockBridge((req, res) => {
    assert.equal(req.auth, `Bearer ${token}`);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.path === '/api/windows') {
      res.end(JSON.stringify({
        windows: [
          {
            host: 'local',
            kind: 'local',
            conversations: [
              { cascadeId: 'c1', title: 'Refactor core', status: 'running' },
              { cascadeId: 'c2', title: 'Approve deploy', status: 'waiting' }
            ]
          },
          {
            host: 'gpu-1',
            kind: 'ssh',
            conversations: [{ cascadeId: 'c3', title: 'Train model', status: 'idle' }]
          },
          {
            host: 'offline-box',
            kind: 'ssh',
            open: false,
            connected: false,
            conversations: []
          }
        ]
      }));
      return;
    }
    if (req.method === 'POST' && req.path === '/api/pet/hook/stop') {
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false }));
  });

  try {
    const bridgeInfoPath = join(root, 'pet-bridge.json');
    writeFileSync(bridgeInfoPath, JSON.stringify({ url: bridge.url, token }), 'utf8');

    // 1. SessionStart
    const ss = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'SessionStart',
      conversationId: 'conv-1',
      workspacePaths: [wsDir]
    });
    assert.equal(ss.code, 0);
    const ssOut = JSON.parse(ss.stdout);
    assert.equal(ssOut.injectSteps.length, 1);
    const ssMsg = ssOut.injectSteps[0].systemMessage.systemMessage;
    assert.ok(ssMsg.includes('Kiko'));
    assert.ok(ssMsg.includes('Open LATER items: 1'));
    assert.ok(ssMsg.includes('pet_bridge'));
    assert.ok(ssMsg.includes('<who_you_are>'));
    assert.ok(ssMsg.includes('<soul>'));
    assert.ok(ssMsg.includes('<chat_style>'));
    assert.ok(ssMsg.includes('<self_notes>'));

    // 2. PreInvocation with invocationNum === 0 -> fetches GET /api/windows and injects summary + time
    const pi0 = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      initialNumSteps: 1,
      conversationId: 'conv-1'
    });
    assert.equal(pi0.code, 0);
    const pi0Out = JSON.parse(pi0.stdout);
    assert.equal(pi0Out.injectSteps.length, 1);
    const pi0Msg = pi0Out.injectSteps[0].systemMessage.systemMessage;
    assert.match(pi0Msg, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
    assert.ok(pi0Msg.includes('local'));
    assert.ok(pi0Msg.includes('gpu-1'));
    assert.equal(pi0Msg.includes('offline-box'), false, 'PreInvocation must omit disconnected windows');
    assert.ok(pi0Msg.includes('1 running'));
    assert.ok(pi0Msg.includes('1 waiting'));
    assert.ok(pi0Msg.includes('(id:c1)'), 'PreInvocation should include cascadeId for running highlight');
    assert.ok(pi0Msg.includes('(id:c2)'), 'PreInvocation should include cascadeId for waiting highlight');
    assert.equal(bridge.requests.filter(r => r.path === '/api/windows').length, 1);

    // 3. PreInvocation with invocationNum > 0 -> returns {} and makes ZERO HTTP calls!
    const pi1 = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreInvocation',
      invocationNum: 1,
      initialNumSteps: 3,
      conversationId: 'conv-1'
    });
    assert.equal(pi1.code, 0);
    assert.deepEqual(JSON.parse(pi1.stdout), {});
    assert.equal(bridge.requests.filter(r => r.path === '/api/windows').length, 1);

    // 3b. PreInvocation with proto3 default-zero omitted (undefined) or int64 string "0" -> injects live summary!
    const piOmitted = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreInvocation',
      conversationId: 'conv-1'
    });
    assert.equal(piOmitted.code, 0);
    assert.equal(JSON.parse(piOmitted.stdout).injectSteps.length, 1);

    const piStrZero = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreInvocation',
      invocationNum: '0',
      conversationId: 'conv-1'
    });
    assert.equal(piStrZero.code, 0);
    assert.equal(JSON.parse(piStrZero.stdout).injectSteps.length, 1);

    const piStrTwo = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreInvocation',
      invocationNum: '2',
      conversationId: 'conv-1'
    });
    assert.equal(piStrTwo.code, 0);
    assert.deepEqual(JSON.parse(piStrTwo.stdout), {});
    assert.equal(bridge.requests.filter(r => r.path === '/api/windows').length, 3);

    // 4. PreToolUse: allow pet_bridge MCP (wrapped & direct) + safe workspace reads/writes;
    // block auto-allow on writes into .agents/ or .git/ and everything outside workspaceDir.
    const ptMcpAllow = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't1', name: 'call_mcp_tool', args: { ServerName: 'pet_bridge', ToolName: 'pet_emote' } }
    });
    assert.deepEqual(JSON.parse(ptMcpAllow.stdout), { decision: 'allow' });

    const ptDirectMcp = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't1b', name: 'mcp_pet_bridge_pet_emote', args: { mood: 'happy' } }
    });
    assert.deepEqual(JSON.parse(ptDirectMcp.stdout), { decision: 'allow' });

    const ptDirectMcp2 = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't1c', name: 'pet_bridge_windows_list', args: {} }
    });
    assert.deepEqual(JSON.parse(ptDirectMcp2.stdout), { decision: 'allow' });

    const ptMcpOther = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't2', name: 'call_mcp_tool', args: { ServerName: 'other_mcp', ToolName: 'foo' } }
    });
    assert.deepEqual(JSON.parse(ptMcpOther.stdout), {});

    const ptWsRead = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't3', name: 'read_file', args: { Path: join(wsDir, 'MEMORY.md') } }
    });
    assert.deepEqual(JSON.parse(ptWsRead.stdout), { decision: 'allow' });

    // Reads inside .agents/ stay allowed, while writes/edits inside .agents/ and .git/ must NOT auto-allow!
    const ptAgentsRead = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't3b', name: 'read_file', args: { Path: join(wsDir, '.agents', 'hooks.json') } }
    });
    assert.deepEqual(JSON.parse(ptAgentsRead.stdout), { decision: 'allow' });

    const ptAgentsWrite = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't3c', name: 'write_file', args: { Path: join(wsDir, '.agents', 'hooks.json') } }
    });
    assert.deepEqual(JSON.parse(ptAgentsWrite.stdout), {});

    const ptMcpCfgEdit = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't3d', name: 'edit_file', args: { Path: join(wsDir, '.agents', 'plugins', 'pet', 'mcp_config.json') } }
    });
    assert.deepEqual(JSON.parse(ptMcpCfgEdit.stdout), {});

    const ptGitWrite = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't3e', name: 'write_file', args: { Path: join(wsDir, '.git', 'HEAD') } }
    });
    assert.deepEqual(JSON.parse(ptGitWrite.stdout), {});

    const ptAgentsTraverseWrite = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't3f', name: 'write_file', args: { Path: join(wsDir, 'timeline', '..', '.agents', 'hooks.json') } }
    });
    assert.deepEqual(JSON.parse(ptAgentsTraverseWrite.stdout), {});
    assert.equal(isProtectedWorkspaceSubpath(wsDir, join(wsDir, '.agents', 'hooks.json')), true);
    assert.equal(isProtectedWorkspaceSubpath(wsDir, join(wsDir, '.git', 'config')), true);
    assert.equal(isProtectedWorkspaceSubpath(wsDir, join(wsDir, 'MEMORY.md')), false);

    const ptWsWrite = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't4', name: 'write_file', args: { Path: join(wsDir, 'timeline', 'note.md') } }
    });
    assert.deepEqual(JSON.parse(ptWsWrite.stdout), { decision: 'allow' });

    const ptOutside = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't5', name: 'write_file', args: { Path: join(outsideDir, 'evil.txt') } }
    });
    assert.deepEqual(JSON.parse(ptOutside.stdout), {});

    const ptTraversal = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      toolCall: { id: 't6', name: 'read_file', args: { Path: join(wsDir, '..', 'outside', 'secret.txt') } }
    });
    assert.deepEqual(JSON.parse(ptTraversal.stdout), {});
    assert.equal(isPathInsideWorkspace(wsDir, join(wsDir, '..', 'outside', 'secret.txt')), false);

    const ptRelInside = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      cwd: wsDir,
      toolCall: { id: 't7', name: 'read_file', args: { Path: 'MEMORY.md' } }
    });
    assert.deepEqual(JSON.parse(ptRelInside.stdout), { decision: 'allow' });

    const ptRelOutsideCwd = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'PreToolUse',
      cwd: outsideDir,
      toolCall: { id: 't8', name: 'read_file', args: { Path: 'MEMORY.md' } }
    });
    assert.deepEqual(JSON.parse(ptRelOutsideCwd.stdout), {});

    // 4b. PreToolUse allows READ-ONLY access to this conversation's own .system_generated spill output,
    // while strictly blocking writes, other conversation IDs, and path traversal.
    const appDataWs = join(root, 'antigravity-home', 'plugin_data', 'agy-max', 'pet-workspace');
    const ownConvId = '681a6edd-a0ca-4f2c-aedb-e769ed4db1e5';
    const otherConvId = '11111111-2222-3333-4444-555555555555';
    const ownSpillFile = join(root, 'antigravity-home', 'brain', ownConvId, '.system_generated', 'steps', '6', 'output.txt');
    const otherSpillFile = join(root, 'antigravity-home', 'brain', otherConvId, '.system_generated', 'steps', '6', 'output.txt');
    mkdirSync(dirname(ownSpillFile), { recursive: true });
    mkdirSync(dirname(otherSpillFile), { recursive: true });
    mkdirSync(appDataWs, { recursive: true });
    writeFileSync(ownSpillFile, 'spilled windows_list output', 'utf8');
    writeFileSync(otherSpillFile, 'other conversation secret', 'utf8');

    assert.equal(isOwnSystemGeneratedPath(ownSpillFile, ownConvId, appDataWs), true);
    assert.equal(isOwnSystemGeneratedPath(otherSpillFile, ownConvId, appDataWs), false);
    assert.equal(isOwnSystemGeneratedPath(join(dirname(ownSpillFile), '..', '..', '..', 'secret.txt'), ownConvId, appDataWs), false);

    const ptOwnSpillRead = await runHookProcess([bridgeInfoPath, appDataWs], {
      hookEventName: 'PreToolUse',
      conversationId: ownConvId,
      toolCall: { id: 't9', name: 'read_file', args: { Path: ownSpillFile } }
    });
    assert.deepEqual(JSON.parse(ptOwnSpillRead.stdout), { decision: 'allow' });

    const ptOwnSpillWrite = await runHookProcess([bridgeInfoPath, appDataWs], {
      hookEventName: 'PreToolUse',
      conversationId: ownConvId,
      toolCall: { id: 't10', name: 'write_file', args: { Path: ownSpillFile } }
    });
    assert.deepEqual(JSON.parse(ptOwnSpillWrite.stdout), {});

    const ptOtherSpillRead = await runHookProcess([bridgeInfoPath, appDataWs], {
      hookEventName: 'PreToolUse',
      conversationId: ownConvId,
      toolCall: { id: 't11', name: 'read_file', args: { Path: otherSpillFile } }
    });
    assert.deepEqual(JSON.parse(ptOtherSpillRead.stdout), {});

    // 5. Stop -> POST /api/pet/hook/stop and output {}.
    const stopRes = await runHookProcess([bridgeInfoPath, wsDir], {
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      terminationReason: 'NO_TOOL_CALL',
      transcriptPath: '/tmp/transcript.jsonl',
      error: ''
    });
    assert.equal(stopRes.code, 0);
    assert.deepEqual(JSON.parse(stopRes.stdout), {});
    const stopCalls = bridge.requests.filter(r => r.path === '/api/pet/hook/stop');
    assert.equal(stopCalls.length, 1);
    assert.deepEqual(stopCalls[0].body, {
      conversationId: 'conv-1',
      terminationReason: 'NO_TOOL_CALL',
      transcriptPath: '/tmp/transcript.jsonl',
      error: ''
    });

    // 6. Fail-open checks: malformed stdin + dead bridge.
    const badJson = await runHookProcess([bridgeInfoPath, wsDir], '{not-json');
    assert.equal(badJson.code, 0);
    assert.deepEqual(JSON.parse(badJson.stdout), {});

    const deadBridgePath = join(root, 'missing-bridge.json');
    const piDead = await runHookProcess([deadBridgePath, wsDir], {
      hookEventName: 'PreInvocation',
      invocationNum: 0
    });
    assert.equal(piDead.code, 0);
    assert.deepEqual(JSON.parse(piDead.stdout), {});

    const stopTimeout = await handleHookPayload(
      { hookEventName: 'Stop', conversationId: 'c-timeout', terminationReason: 'ERROR', error: 'boom' },
      {
        bridgeInfoPath,
        workspaceDir: wsDir,
        timeoutMs: 100,
        fetcher: () => Promise.reject(new Error('ECONNREFUSED'))
      }
    );
    assert.deepEqual(stopTimeout, {});
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('mcp-server.mjs supports Content-Length UTF-8 framing and flushes in-flight tool calls before clean EOF exit', async () => {
  const root = makeTempDir('pet-mcp-lsp-');
  const token = 'tok-lsp-utf8';
  const bridge = await startMockBridge(async (req, res) => {
    await new Promise(r => setTimeout(r, 40));
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, bubble: req.body?.bubble || '' }));
  });

  try {
    const bridgeInfoPath = join(root, 'pet-bridge.json');
    writeFileSync(bridgeInfoPath, JSON.stringify({ url: bridge.url, token }), 'utf8');

    const child = spawn(process.execPath, [MCP_SERVER_PATH, bridgeInfoPath, root], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const chunks = [];
    child.stdout.on('data', c => chunks.push(c));

    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id: 77,
      method: 'tools/call',
      params: { name: 'pet_emote', arguments: { mood: 'happy', bubble: '测试中文气泡🎉' } }
    });
    const bytes = Buffer.from(payload, 'utf8');
    child.stdin.write(`Content-Length: ${bytes.length}\r\n\r\n`);
    child.stdin.end(bytes);

    const code = await new Promise((resolveExit, rejectExit) => {
      const timer = setTimeout(() => rejectExit(new Error('Timed out waiting for LSP EOF exit')), 4000);
      child.on('exit', c => {
        clearTimeout(timer);
        resolveExit(c);
      });
    });

    assert.equal(code, 0);
    const outBuf = Buffer.concat(chunks);
    const sep = outBuf.indexOf('\r\n\r\n');
    assert.ok(sep > 0, 'Expected Content-Length framed response');
    const header = outBuf.subarray(0, sep).toString('ascii');
    const bodyBuf = outBuf.subarray(sep + 4);
    const lenMatch = header.match(/Content-Length:\s*(\d+)/i);
    assert.ok(lenMatch);
    assert.equal(Number(lenMatch[1]), bodyBuf.length);
    const resp = JSON.parse(bodyBuf.toString('utf8'));
    assert.equal(resp.id, 77);
    assert.equal(resp.result.isError, false);
    assert.deepEqual(JSON.parse(resp.result.content[0].text), { ok: true, bubble: '测试中文气泡🎉' });
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('compactWindowsListPayload shrinks verbose window snapshots, prioritizes active chats, and honors filters', () => {
  const verbose = {
    ok: true,
    updatedAt: 1700000000000,
    summary: { totalWindows: 2, openWindows: 1, running: 1, waiting: 1, unread: 0, failed: 1 },
    availableHosts: [{ host: 'gpu-1', detail: 'huge unused metadata' }],
    windows: [
      {
        targetId: 'win-1',
        host: '',
        title: '本机',
        kind: 'local',
        open: true,
        connected: true,
        email: 'user@example.com',
        activeCascadeId: 'cid-run',
        projects: [{ id: 'p1', name: 'HugeProjectList', folderUri: 'file:///a/b/c' }],
        counts: { total: 4, running: 1, waiting: 1, unread: 0, failed: 1, idle: 1 },
        conversations: [
          { id: 'cid-idle', cascadeId: 'cid-idle', title: 'Old idle', projectName: 'proj', status: 'idle', running: false, idle: true, workspaceUri: 'file:///x', updatedAtMs: 100 },
          { id: 'cid-run', cascadeId: 'cid-run', title: 'Active task', projectName: 'agy-max', status: 'running', running: true, idle: false, workspaceUri: 'file:///y', updatedAtMs: 200 },
          { id: 'cid-wait', cascadeId: 'cid-wait', title: 'Needs OK', projectName: 'agy-max', status: 'waiting', waiting: true, updatedAtMs: 150 },
          { id: 'cid-fail', cascadeId: 'cid-fail', title: 'Broken build', projectName: 'agy-max', status: 'failed', failed: true, error: 'exit 1', updatedAtMs: 120 }
        ]
      },
      {
        targetId: '',
        host: 'gpu-1',
        title: 'gpu-1',
        kind: 'ssh',
        open: false,
        connected: false,
        counts: { total: 0, running: 0, waiting: 0, unread: 0, failed: 0, idle: 0 },
        projects: [],
        conversations: []
      }
    ]
  };

  const compact = compactWindowsListPayload(verbose, { limit: 3 });
  assert.equal(compact.ok, true);
  assert.equal('availableHosts' in compact, false);
  assert.equal(compact.windows.length, 1);
  assert.equal(compact.summary.totalWindows, 1);
  assert.equal(compact.summary.openWindows, 1);
  assert.equal('projects' in compact.windows[0], false);
  assert.equal('email' in compact.windows[0], false);
  assert.deepEqual(
    compact.windows[0].conversations.map(c => c.cascadeId),
    ['cid-fail', 'cid-wait', 'cid-run']
  );
  assert.equal(compact.windows[0].conversations[0].error, 'exit 1');
  assert.equal(compact.windows[0].omittedConversations, 1);

  const activeOnly = compactWindowsListPayload(verbose, { status: 'active', includeClosed: true });
  assert.equal(activeOnly.windows.length, 1);
  assert.equal(activeOnly.windows[0].conversations.length, 3);
  assert.equal(activeOnly.windows[0].conversations.some(c => c.status === 'idle'), false);
});

