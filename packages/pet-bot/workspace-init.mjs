import { randomBytes, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

const PRE_TOOL_USE_MATCHER = [
  'call_mcp_tool',
  'mcp_pet_bridge_.*',
  'pet_bridge_.*',
  'read_file',
  'write_file',
  'edit_file',
  'view_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'list_dir',
  'find_by_name',
  'grep_search',
  'view_file_outline',
  'view_code_item'
].join('|');

export function toPosixPath(filePath) {
  return String(filePath || '').replaceAll('\\', '/');
}

function expandHome(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return join(homedir(), s.slice(2));
  return s;
}

export function resolvePetWorkspaceDir(dataDir, customDir) {
  const custom = expandHome(customDir);
  if (custom) return resolve(custom);
  const baseData = expandHome(dataDir);
  if (baseData) return resolve(baseData, 'pet-workspace');
  return resolve(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-max', 'pet-workspace');
}

function renameWithRetry(from, to, attempts = 5) {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (i >= attempts - 1 || !RETRYABLE_RENAME_CODES.has(error?.code)) throw error;
      try { Atomics.wait(WAIT_BUF, 0, 0, 40 * (i + 1)); } catch {}
    }
  }
}

function assertNotSymlink(filePath) {
  const st = lstatSync(filePath, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) {
    throw new Error(`Refusing to write through symbolic link: ${filePath}`);
  }
}

function writeAtomicText(filePath, content, mode = 0o644) {
  assertNotSymlink(filePath);
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.pet-tmp-${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, content, { encoding: 'utf8', mode });
    renameWithRetry(tmp, filePath);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

function writeIfMissing(filePath, content, createdFiles, relPath) {
  if (existsSync(filePath)) return false;
  writeAtomicText(filePath, content);
  if (createdFiles && relPath) createdFiles.push(relPath);
  return true;
}

function readTextSafe(filePath) {
  try {
    if (!existsSync(filePath)) return '';
    return readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
}

export function quoteCommandArg(filePath, platform = process.platform) {
  const raw = toPosixPath(filePath);
  if (/[\r\n\0]/.test(raw)) {
    throw new Error('Hook command path contains illegal control characters');
  }
  if (platform === 'win32') {
    if (/["%]/.test(raw)) {
      throw new Error('Hook command path contains unsafe Windows shell characters (" or %)');
    }
    return `"${raw}"`;
  }
  const escaped = raw.replace(/(["$`])/g, '\\$1');
  return `"${escaped}"`;
}

function resolveModuleDir({ pluginRoot, dataDir, moduleDir } = {}) {
  if (moduleDir) return resolve(expandHome(moduleDir));
  const resolvedSelf = resolve(SELF_DIR);
  if (existsSync(join(resolvedSelf, 'hook-runner.mjs')) && existsSync(join(resolvedSelf, 'mcp-server.mjs'))) {
    return resolvedSelf;
  }
  if (pluginRoot) {
    const direct = resolve(expandHome(pluginRoot));
    if (existsSync(join(direct, 'hook-runner.mjs')) && existsSync(join(direct, 'mcp-server.mjs'))) {
      return direct;
    }
    const pkgDir = resolve(direct, 'packages', 'pet-bot');
    if (existsSync(join(pkgDir, 'hook-runner.mjs')) && existsSync(join(pkgDir, 'mcp-server.mjs'))) {
      return pkgDir;
    }
  }
  if (dataDir) {
    const installedDir = resolve(expandHome(dataDir), 'modules', 'pet-bot');
    if (existsSync(join(installedDir, 'hook-runner.mjs')) && existsSync(join(installedDir, 'mcp-server.mjs'))) {
      return installedDir;
    }
  }
  return pluginRoot ? resolve(expandHome(pluginRoot), 'packages', 'pet-bot') : resolvedSelf;
}

function buildAgentsMd() {
  return [
    '# Pet Companion Workspace',
    '',
    '@[bot](BOT.md)',
    '@[style](STYLE.md)',
    '@[memory](MEMORY.md)',
    '',
    '## Workspace Files',
    '- `BOT.md` — Persona, identity, and core boundaries.',
    '- `STYLE.md` — Tone, brevity, and conversational habits.',
    '- `MEMORY.md` — Durable user preferences, project facts, and notes.',
    '- `LATER.md` — Follow-up reminders and deferred tasks.',
    '- `WATCH.md` — Event routing rules (`waiting|failed|done|running|any -> tell|notify|ignore`).',
    '- `timeline/` — Daily chronological logs (`YYYY-MM-DD.md`) and chat history (`chat.jsonl`).',
    '',
    '## `pet_bridge` MCP Tools (`call_mcp_tool` with `ServerName: "pet_bridge"`)',
    'Call directly without extra schema discovery:',
    '- `pet_emote({ mood, anim?, bubble?, durationMs? })` — Update 3D pet state (`idle|working|thinking|waiting|alert|happy`) and optional short speech bubble.',
    '- `pet_notify({ title, body, host?, cascadeId?, severity?, actions? })` — Show a concise bottom-right notification card.',
    '- `pet_memory_update({ action?, text, section? })` — Update `MEMORY.md` (`action`: `append|remove|replace`, default `append`).',
    '- `pet_later_add({ text, title?, due?, host?, cascadeId?, note? })` — Add a reminder item to `LATER.md`.',
    '- `windows_list({})` — List active local, SSH, WSL, and Colab windows and their conversations.',
    '- `window_focus({ host?, targetId?, cascadeId? })` — Focus an existing window/conversation or open a configured remote host.',
    '- `project_create({ name, folderPath, host? })` — Register a project folder in Antigravity.',
    '- `conversation_create({ projectId?, folderPath?, host?, targetId?, title?, model?, prompt? })` — Start a new conversation in a target project/window.',
    '- `conversation_send({ cascadeId, text, host?, targetId? })` — Send an instruction to a running or idle conversation.',
    '- `conversation_cancel({ cascadeId, host?, targetId? })` — Stop an active generation in a conversation.',
    '- `conversation_read({ cascadeId, limit?, host?, targetId? })` — Read recent turns from a conversation.',
    ''
  ].join('\n');
}

function buildBotMd(petName) {
  const safeName = String(petName || 'Mochi').trim() || 'Mochi';
  return [
    `# ${safeName}`,
    '',
    `- Name: ${safeName}`,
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
  ].join('\n');
}

function buildStyleMd() {
  return [
    '# Communication Style',
    '',
    '- Match the user language automatically (Chinese or English).',
    '- Be warm, concise, and direct — lead with the answer or status.',
    '- Avoid filler greetings or repetitive summaries.',
    '- Keep 3D pet speech bubbles short (<= 40 characters) so they stay crisp above the avatar.',
    '- Use `pet_emote` naturally: `thinking` while inspecting, `working` while dispatching, `happy` on completion, `alert` on failures.',
    ''
  ].join('\n');
}

function buildMemoryMd() {
  return [
    '# Memory',
    '',
    '## Preferences',
    '',
    '## Projects',
    '',
    '## Notes',
    ''
  ].join('\n');
}

function buildLaterMd() {
  return [
    '# Later',
    '',
    '<!-- Follow-up reminders managed by pet-bot. Format: - [ ] [L-xxxxxx] summary (due: YYYY-MM-DD | host: local) -->',
    ''
  ].join('\n');
}

function buildWatchMd() {
  return [
    '# Watch Rules',
    '',
    '<!-- Syntax: [type] [project:<name>] [host:<name>] [chat:<id>] -> tell|notify|ignore -->',
    '<!-- Event types: waiting, failed, done, running, any. First matching rule wins. -->',
    '',
    '- waiting -> tell',
    '- failed -> notify',
    '- done -> notify',
    ''
  ].join('\n');
}

function buildSkillMemoryKeeper() {
  return [
    '---',
    'name: memory-keeper',
    'description: >-',
    '  Maintain durable user preferences, project facts, follow-up reminders, and daily',
    '  timeline logs inside the pet workspace (MEMORY.md, LATER.md, timeline/). Use when',
    '  the user shares a lasting preference, asks you to remember something, or schedules a follow-up.',
    '---',
    '',
    '# Memory Keeper',
    '',
    '## When to Update Memory',
    '- Use `pet_memory_update` (`action: "append"`) for durable preferences, recurring hosts/repos, and key decisions.',
    '- Choose an appropriate section: `Preferences`, `Projects`, or `Notes`.',
    '- Remove outdated facts with `pet_memory_update` (`action: "remove"`) instead of leaving contradictions.',
    '- Never store credentials, tokens, or secrets.',
    '',
    '## When to Track Follow-Ups',
    '- Use `pet_later_add` whenever the user asks to be reminded later or defers a task.',
    '- Include `due`, `host`, or `cascadeId` when known so jumping back is one click away.',
    ''
  ].join('\n');
}

function buildSkillWorkspaceOverseer() {
  return [
    '---',
    'name: workspace-overseer',
    'description: >-',
    '  Inspect and coordinate Antigravity windows and conversations across local, SSH, WSL,',
    '  and Colab environments using pet_bridge MCP tools. Use when checking task status,',
    '  focusing a window, dispatching instructions, reading outputs, or stopping a stuck session.',
    '---',
    '',
    '# Workspace Overseer',
    '',
    '## Standard Workflow',
    '1. Call `windows_list` to get current hosts, window IDs, and conversation states (`running`, `waiting`, `unread`, `idle`).',
    '2. To inspect progress, call `conversation_read` with the target `cascadeId` and a small `limit` (e.g. 6).',
    '3. To follow up in another session without switching the user away, call `conversation_send`.',
    '4. To bring a specific window or remote host to the foreground, call `window_focus`.',
    '5. To start fresh work, call `project_create` (if needed) followed by `conversation_create`.',
    '6. Only call `conversation_cancel` when a session is clearly stuck or the user asked to stop it.',
    ''
  ].join('\n');
}

function buildSkillPetEmote() {
  return [
    '---',
    'name: pet-emote',
    'description: >-',
    '  Drive the 3D desktop pet expression, animation, speech bubble, and bottom-right',
    '  notification cards via pet_emote and pet_notify. Use to reflect live mood transitions',
    '  and deliver concise non-intrusive status updates.',
    '---',
    '',
    '# Pet Emote & Notify',
    '',
    '## Moods',
    '- `idle`: calm resting state.',
    '- `thinking`: inspecting logs, reading conversations, or planning.',
    '- `working`: actively orchestrating tasks or running multi-window actions.',
    '- `waiting`: a window needs user input or approval.',
    '- `alert`: a build/test failed or an urgent issue occurred.',
    '- `happy`: task completed cleanly or milestone reached.',
    '',
    '## Notification Etiquette',
    '- Keep `bubble` text concise (<= 40 chars).',
    '- Only call `pet_notify` for genuinely useful updates; include `host` and `cascadeId` so the user can jump straight to the window.',
    ''
  ].join('\n');
}

function buildHooksConfig({ hookRunnerPath, bridgeInfoPath, workspaceDir }) {
  const cmd = `node ${quoteCommandArg(hookRunnerPath)} ${quoteCommandArg(bridgeInfoPath)} ${quoteCommandArg(workspaceDir)}`;
  const handler = {
    type: 'command',
    command: cmd,
    timeout: 5
  };
  return {
    'pet-bot': {
      enabled: true,
      SessionStart: [{ ...handler }],
      PreInvocation: [{ ...handler }],
      PreToolUse: [
        {
          matcher: PRE_TOOL_USE_MATCHER,
          hooks: [{ ...handler }]
        }
      ],
      Stop: [{ ...handler }]
    }
  };
}

function buildPluginManifest() {
  return {
    name: 'pet',
    displayName: 'Antigravity Pet Bridge',
    version: '1.5.0',
    description: 'Local MCP bridge connecting the 3D desktop pet workspace to Antigravity multi-window orchestration.'
  };
}

function buildMcpConfig({ mcpServerPath, bridgeInfoPath, workspaceDir }) {
  return {
    mcpServers: {
      bridge: {
        command: 'node',
        args: [
          toPosixPath(mcpServerPath),
          toPosixPath(bridgeInfoPath),
          toPosixPath(workspaceDir)
        ]
      }
    }
  };
}

export function ensurePetWorkspace({ workspaceDir, pluginRoot, dataDir, bridgeInfoPath, petName, moduleDir } = {}) {
  const wsDir = workspaceDir
    ? resolvePetWorkspaceDir(dataDir, workspaceDir)
    : resolvePetWorkspaceDir(dataDir, '');
  const resolvedBridgeInfo = bridgeInfoPath
    ? resolve(expandHome(bridgeInfoPath))
    : resolve(dataDir ? expandHome(dataDir) : dirname(wsDir), 'pet-bridge.json');
  const resolvedModDir = resolveModuleDir({ pluginRoot, dataDir, moduleDir });
  const hookRunnerPath = resolve(resolvedModDir, 'hook-runner.mjs');
  const mcpServerPath = resolve(resolvedModDir, 'mcp-server.mjs');

  const createdFiles = [];
  const refreshedFiles = [];

  mkdirSync(wsDir, { recursive: true });
  mkdirSync(join(wsDir, '.git'), { recursive: true });
  mkdirSync(join(wsDir, 'timeline'), { recursive: true });
  mkdirSync(join(wsDir, '.agents', 'skills', 'memory-keeper'), { recursive: true });
  mkdirSync(join(wsDir, '.agents', 'skills', 'workspace-overseer'), { recursive: true });
  mkdirSync(join(wsDir, '.agents', 'skills', 'pet-emote'), { recursive: true });
  mkdirSync(join(wsDir, '.agents', 'plugins', 'pet'), { recursive: true });

  // Portable Git boundary marker (no git binary required).
  writeIfMissing(join(wsDir, '.git', 'HEAD'), 'ref: refs/heads/main\n', createdFiles, '.git/HEAD');

  // User-editable files: NEVER overwrite if they already exist.
  writeIfMissing(join(wsDir, 'AGENTS.md'), buildAgentsMd(), createdFiles, 'AGENTS.md');
  writeIfMissing(join(wsDir, 'BOT.md'), buildBotMd(petName), createdFiles, 'BOT.md');
  writeIfMissing(join(wsDir, 'STYLE.md'), buildStyleMd(), createdFiles, 'STYLE.md');
  writeIfMissing(join(wsDir, 'MEMORY.md'), buildMemoryMd(), createdFiles, 'MEMORY.md');
  writeIfMissing(join(wsDir, 'LATER.md'), buildLaterMd(), createdFiles, 'LATER.md');
  writeIfMissing(join(wsDir, 'WATCH.md'), buildWatchMd(), createdFiles, 'WATCH.md');

  // Workspace skills (create if missing so user customizations are preserved).
  writeIfMissing(
    join(wsDir, '.agents', 'skills', 'memory-keeper', 'SKILL.md'),
    buildSkillMemoryKeeper(),
    createdFiles,
    '.agents/skills/memory-keeper/SKILL.md'
  );
  writeIfMissing(
    join(wsDir, '.agents', 'skills', 'workspace-overseer', 'SKILL.md'),
    buildSkillWorkspaceOverseer(),
    createdFiles,
    '.agents/skills/workspace-overseer/SKILL.md'
  );
  writeIfMissing(
    join(wsDir, '.agents', 'skills', 'pet-emote', 'SKILL.md'),
    buildSkillPetEmote(),
    createdFiles,
    '.agents/skills/pet-emote/SKILL.md'
  );

  // Runtime wiring files: ALWAYS refresh with current absolute forward-slash paths.
  const hooksPath = join(wsDir, '.agents', 'hooks.json');
  const hooksConfig = buildHooksConfig({ hookRunnerPath, bridgeInfoPath: resolvedBridgeInfo, workspaceDir: wsDir });
  writeAtomicText(hooksPath, JSON.stringify(hooksConfig, null, 2) + '\n');
  refreshedFiles.push('.agents/hooks.json');

  const pluginJsonPath = join(wsDir, '.agents', 'plugins', 'pet', 'plugin.json');
  writeAtomicText(pluginJsonPath, JSON.stringify(buildPluginManifest(), null, 2) + '\n');
  refreshedFiles.push('.agents/plugins/pet/plugin.json');

  const mcpConfigPath = join(wsDir, '.agents', 'plugins', 'pet', 'mcp_config.json');
  const mcpConfig = buildMcpConfig({ mcpServerPath, bridgeInfoPath: resolvedBridgeInfo, workspaceDir: wsDir });
  writeAtomicText(mcpConfigPath, JSON.stringify(mcpConfig, null, 2) + '\n');
  refreshedFiles.push('.agents/plugins/pet/mcp_config.json');

  return {
    workspaceDir: wsDir,
    bridgeInfoPath: resolvedBridgeInfo,
    hookRunnerPath: toPosixPath(hookRunnerPath),
    mcpServerPath: toPosixPath(mcpServerPath),
    hooksPath,
    mcpConfigPath,
    createdFiles,
    refreshedFiles
  };
}

function extractPetName(botMd) {
  const lines = String(botMd || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    const fieldMatch = line.match(/^(?:[-*]\s*)?(?:name|名字|名称|昵称|名稱|暱稱)\s*[:：]\s*(.+)$/i);
    if (fieldMatch && fieldMatch[1].trim()) return fieldMatch[1].trim();
  }
  for (const raw of lines) {
    const headingMatch = raw.trim().match(/^#\s+(.+)$/);
    if (headingMatch && headingMatch[1].trim()) return headingMatch[1].trim();
  }
  return 'Mochi';
}

export function readPetProfile(workspaceDir) {
  const wsDir = resolve(workspaceDir);
  const bot = readTextSafe(join(wsDir, 'BOT.md'));
  const style = readTextSafe(join(wsDir, 'STYLE.md'));
  const memory = readTextSafe(join(wsDir, 'MEMORY.md'));
  const later = readTextSafe(join(wsDir, 'LATER.md'));
  const watch = readTextSafe(join(wsDir, 'WATCH.md'));
  return {
    workspaceDir: wsDir,
    name: extractPetName(bot),
    bot,
    style,
    memory,
    later,
    watch,
    laterItems: listLaterItems(wsDir)
  };
}

function normalizeSectionHeading(section) {
  return String(section || '').replace(/^#+\s*/, '').trim();
}

function findSectionRange(lines, sectionName) {
  const target = normalizeSectionHeading(sectionName).toLowerCase();
  if (!target) return null;
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^##\s+(.+?)\s*$/);
    if (match && match[1].trim().toLowerCase() === target) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

function normalizeBulletText(line) {
  return String(line || '').trim().replace(/^[-*+]\s+/, '').trim();
}

export function updatePetMemory(workspaceDir, { action = 'append', text = '', section } = {}) {
  const wsDir = resolve(workspaceDir);
  const memPath = join(wsDir, 'MEMORY.md');
  const rawAction = String(action || 'append').trim().toLowerCase();
  const normalizedAction = rawAction === 'add'
    ? 'append'
    : (rawAction === 'delete' ? 'remove' : (rawAction === 'set' ? 'replace' : rawAction));
  const cleanText = String(text ?? '').trim();
  const sectionName = normalizeSectionHeading(section);

  const existing = readTextSafe(memPath) || buildMemoryMd();
  let next = existing;
  let changed = false;

  if (normalizedAction === 'replace') {
    if (!sectionName) {
      next = cleanText ? `${cleanText}\n` : buildMemoryMd();
      changed = next !== existing;
    } else {
      const lines = existing.replace(/\r\n/g, '\n').split('\n');
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      const range = findSectionRange(lines, sectionName);
      const bodyLines = cleanText ? cleanText.replace(/\r\n/g, '\n').split('\n') : [];
      if (range) {
        const before = lines.slice(0, range.start + 1);
        const after = lines.slice(range.end);
        const merged = [...before, ...bodyLines];
        if (after.length) merged.push('', ...after);
        next = merged.join('\n') + '\n';
      } else {
        if (lines.length) lines.push('');
        lines.push(`## ${sectionName}`, ...bodyLines);
        next = lines.join('\n') + '\n';
      }
      changed = next !== existing;
    }
  } else if (normalizedAction === 'remove') {
    if (!cleanText) {
      return { ok: false, action: normalizedAction, section: sectionName, changed: false, memory: existing, path: memPath, error: 'text is required for remove' };
    }
    const needle = normalizeBulletText(cleanText).toLowerCase();
    const lines = existing.replace(/\r\n/g, '\n').split('\n');
    const range = sectionName ? findSectionRange(lines, sectionName) : null;
    const fromIdx = range ? range.start + 1 : 0;
    const toIdx = range ? range.end : lines.length;
    const filtered = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i >= fromIdx && i < toIdx && /^\s*[-*+]\s+/.test(line)) {
        const body = normalizeBulletText(line).toLowerCase();
        if (body === needle || body.includes(needle)) {
          changed = true;
          continue;
        }
      }
      filtered.push(line);
    }
    next = filtered.join('\n').replace(/\n*$/, '\n');
  } else if (normalizedAction === 'append') {
    if (!cleanText) {
      return { ok: false, action: normalizedAction, section: sectionName || 'Notes', changed: false, memory: existing, path: memPath, error: 'text is required for append' };
    }
    const targetSection = sectionName || 'Notes';
    const bulletLine = /^[-*+]\s+/.test(cleanText)
      ? cleanText.replace(/\r?\n/g, ' ')
      : `- ${cleanText.replace(/\r?\n/g, ' ')}`;
    const bulletNorm = normalizeBulletText(bulletLine).toLowerCase();
    const lines = existing.replace(/\r\n/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const range = findSectionRange(lines, targetSection);
    if (range) {
      let duplicate = false;
      for (let i = range.start + 1; i < range.end; i++) {
        if (/^\s*[-*+]\s+/.test(lines[i]) && normalizeBulletText(lines[i]).toLowerCase() === bulletNorm) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) {
        let insertAt = range.end;
        while (insertAt > range.start + 1 && lines[insertAt - 1].trim() === '') {
          insertAt--;
        }
        lines.splice(insertAt, 0, bulletLine);
        changed = true;
      }
    } else {
      if (lines.length) lines.push('');
      lines.push(`## ${targetSection}`, bulletLine);
      changed = true;
    }
    next = lines.join('\n') + '\n';
  } else {
    return { ok: false, action: normalizedAction, section: sectionName, changed: false, memory: existing, path: memPath, error: `Unsupported action: ${action}` };
  }

  if (changed || !existsSync(memPath)) {
    writeAtomicText(memPath, next);
  }
  return {
    ok: true,
    action: normalizedAction,
    section: sectionName || (normalizedAction === 'append' ? 'Notes' : ''),
    changed,
    memory: next,
    path: memPath
  };
}

function formatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatLocalTime(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function sanitizeInline(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function appendTimeline(workspaceDir, { who = 'pet', text = '', place = '', ts } = {}) {
  const wsDir = resolve(workspaceDir);
  const timelineDir = join(wsDir, 'timeline');
  mkdirSync(timelineDir, { recursive: true });
  const now = ts !== undefined && ts !== null ? new Date(ts) : new Date();
  const safeDate = Number.isNaN(now.getTime()) ? new Date() : now;
  const dateStr = formatLocalDate(safeDate);
  const timeStr = formatLocalTime(safeDate);
  const filePath = join(timelineDir, `${dateStr}.md`);
  assertNotSymlink(filePath);

  const safeWho = sanitizeInline(who) || 'pet';
  const safePlace = sanitizeInline(place);
  const safeText = sanitizeInline(text);
  const placeSuffix = safePlace ? ` (${safePlace})` : '';
  const entry = `- [${timeStr}] **${safeWho}**${placeSuffix}: ${safeText}`;

  if (!existsSync(filePath)) {
    writeAtomicText(filePath, `# Timeline ${dateStr}\n\n${entry}\n`);
  } else {
    appendFileSync(filePath, `${entry}\n`, 'utf8');
  }
  return { ok: true, file: filePath, date: dateStr, entry };
}

function chatLogPath(workspaceDir) {
  return join(resolve(workspaceDir), 'timeline', 'chat.jsonl');
}

export function appendPetChat(workspaceDir, msg = {}) {
  const wsDir = resolve(workspaceDir);
  const filePath = chatLogPath(wsDir);
  mkdirSync(dirname(filePath), { recursive: true });
  assertNotSymlink(filePath);

  const entry = {
    id: String(msg?.id || `msg_${Date.now()}_${randomBytes(3).toString('hex')}`),
    role: String(msg?.role || 'user'),
    text: String(msg?.text ?? msg?.content ?? ''),
    ts: Number.isFinite(Number(msg?.ts)) ? Number(msg.ts) : Date.now()
  };
  if (msg?.mood) entry.mood = String(msg.mood);
  if (msg?.host) entry.host = String(msg.host);
  if (msg?.cascadeId) entry.cascadeId = String(msg.cascadeId);
  if (msg?.meta && typeof msg.meta === 'object') entry.meta = msg.meta;

  appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

export function readPetChat(workspaceDir, limit = 50) {
  const raw = readTextSafe(chatLogPath(workspaceDir));
  if (!raw) return [];
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') entries.push(parsed);
    } catch {
      // Skip malformed JSONL lines safely.
    }
  }
  const n = Number(limit);
  if (Number.isFinite(n) && n > 0 && entries.length > n) {
    return entries.slice(entries.length - Math.floor(n));
  }
  return entries;
}

function parseLaterMeta(metaBlock) {
  const meta = { due: '', host: '', cascadeId: '', note: '', doneAt: '' };
  if (!metaBlock) return meta;
  for (const part of metaBlock.split('|')) {
    const m = part.trim().match(/^([a-zA-Z]+)\s*:\s*(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'due') meta.due = val;
    else if (key === 'host') meta.host = val;
    else if (key === 'chat' || key === 'cascadeid') meta.cascadeId = val;
    else if (key === 'note') meta.note = val;
    else if (key === 'done') meta.doneAt = val;
  }
  return meta;
}

function formatLaterMeta({ due, host, cascadeId, note, doneAt } = {}) {
  const parts = [];
  if (due) parts.push(`due: ${sanitizeInline(due)}`);
  if (host) parts.push(`host: ${sanitizeInline(host)}`);
  if (cascadeId) parts.push(`chat: ${sanitizeInline(cascadeId)}`);
  if (note) parts.push(`note: ${sanitizeInline(note)}`);
  if (doneAt) parts.push(`done: ${sanitizeInline(doneAt)}`);
  return parts.length ? ` (${parts.join(' | ')})` : '';
}

function parseLaterLine(rawLine, lineIndex) {
  const match = rawLine.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+?)\s*$/);
  if (!match) return null;
  const done = match[1].toLowerCase() === 'x';
  let body = match[2].trim();
  let id = `line-${lineIndex + 1}`;
  const idMatch = body.match(/^\[([A-Za-z0-9_-]{2,40})\]\s+(.+)$/);
  if (idMatch) {
    id = idMatch[1];
    body = idMatch[2].trim();
  }
  let meta = { due: '', host: '', cascadeId: '', note: '', doneAt: '' };
  const metaMatch = body.match(/^(.*?)\s+\(((?:due|host|chat|cascadeId|note|done)\s*:[^)]+)\)\s*$/i);
  if (metaMatch) {
    body = metaMatch[1].trim();
    meta = parseLaterMeta(metaMatch[2]);
  }
  return {
    id,
    done,
    text: body,
    due: meta.due,
    host: meta.host,
    cascadeId: meta.cascadeId,
    note: meta.note,
    doneAt: meta.doneAt,
    raw: rawLine,
    lineIndex
  };
}

export function listLaterItems(workspaceDir) {
  const laterPath = join(resolve(workspaceDir), 'LATER.md');
  const raw = readTextSafe(laterPath);
  if (!raw) return [];
  const items = [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseLaterLine(lines[i], i);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function addLaterItem(workspaceDir, item) {
  const wsDir = resolve(workspaceDir);
  const laterPath = join(wsDir, 'LATER.md');
  const obj = typeof item === 'string' ? { text: item } : (item && typeof item === 'object' ? item : {});
  const rawTitle = sanitizeInline(obj.title);
  const rawText = sanitizeInline(obj.text);
  const text = rawTitle && rawText && rawTitle !== rawText
    ? `${rawTitle}: ${rawText}`
    : (rawText || rawTitle);
  if (!text) {
    throw new Error('Later item text is required');
  }
  const id = sanitizeInline(obj.id).replace(/[^A-Za-z0-9_-]/g, '') || `L-${randomBytes(3).toString('hex')}`;
  const due = sanitizeInline(obj.due);
  const host = sanitizeInline(obj.host);
  const cascadeId = sanitizeInline(obj.cascadeId || obj.chat);
  const note = sanitizeInline(obj.note);
  const createdAt = Date.now();

  const line = `- [ ] [${id}] ${text}${formatLaterMeta({ due, host, cascadeId, note })}`;
  const existing = readTextSafe(laterPath);
  const next = existing
    ? `${existing.replace(/\r\n/g, '\n').replace(/\n*$/, '\n')}${line}\n`
    : `${buildLaterMd()}${line}\n`;
  writeAtomicText(laterPath, next);

  return {
    ok: true,
    id,
    done: false,
    text,
    due,
    host,
    cascadeId,
    note,
    createdAt
  };
}

export function markLaterDone(workspaceDir, id) {
  const wsDir = resolve(workspaceDir);
  const laterPath = join(wsDir, 'LATER.md');
  const targetId = String(id || '').trim();
  if (!targetId) return { ok: false, found: false, id: '' };
  const raw = readTextSafe(laterPath);
  if (!raw) return { ok: false, found: false, id: targetId };

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let matched = null;
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseLaterLine(lines[i], i);
    if (!parsed || parsed.id !== targetId) continue;
    const doneAt = parsed.doneAt || formatLocalDate(new Date());
    const metaText = formatLaterMeta({
      due: parsed.due,
      host: parsed.host,
      cascadeId: parsed.cascadeId,
      note: parsed.note,
      doneAt
    });
    const idPrefix = /^line-\d+$/.test(parsed.id) && !lines[i].includes(`[${parsed.id}]`)
      ? ''
      : `[${parsed.id}] `;
    lines[i] = `- [x] ${idPrefix}${parsed.text}${metaText}`;
    matched = parseLaterLine(lines[i], i);
    break;
  }

  if (!matched) {
    return { ok: false, found: false, id: targetId };
  }
  writeAtomicText(laterPath, lines.join('\n').replace(/\n*$/, '\n'));
  return { ok: true, found: true, item: matched };
}
