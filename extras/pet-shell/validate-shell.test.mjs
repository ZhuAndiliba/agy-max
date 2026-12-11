import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditWorkflowContent, scanSuspiciousUnicode } from '../../scripts/security-check.mjs';
import { PACKAGE_ITEMS } from '../../lib/package.mjs';

const SHELL_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SHELL_DIR, '../..');
const SRC_TAURI = join(SHELL_DIR, 'src-tauri');

const REQUIRED_FILES = [
  'README.md',
  'workflow.yml',
  'validate-shell.test.mjs',
  'src-tauri/Cargo.toml',
  'src-tauri/build.rs',
  'src-tauri/tauri.conf.json',
  'src-tauri/capabilities/default.json',
  'src-tauri/icons/icon.png',
  'src-tauri/icons/icon.ico',
  'src-tauri/src/main.rs',
  'src-tauri/src/lib.rs',
  'src-tauri/src/bridge.rs',
  'src-tauri/src/macos_panel.rs',
];

function readShellFile(relPath) {
  return readFileSync(join(SHELL_DIR, relPath), 'utf8');
}

/**
 * Lightweight Rust lexer that strips comments, normal/raw strings, and char literals,
 * then checks balanced `{}`, `()`, and `[]` delimiters.
 */
function checkRustDelimiters(source, label) {
  const stack = [];
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const closing = new Set(['}', ')', ']']);

  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }

    // Block comment (Rust supports nesting)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (source[i] === '\n') line += 1;
        if (source[i] === '/' && source[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (source[i] === '*' && source[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      assert.equal(depth, 0, `${label}: unterminated block comment`);
      continue;
    }

    // Raw string literal: r"...", r#"..."#, br#"..."#
    if ((ch === 'r' || (ch === 'b' && next === 'r')) && (source[i + (ch === 'b' ? 2 : 1)] === '#' || source[i + (ch === 'b' ? 2 : 1)] === '"')) {
      const prev = i > 0 ? source[i - 1] : ' ';
      if (!/[A-Za-z0-9_]/.test(prev)) {
        let j = i + (ch === 'b' ? 2 : 1);
        let hashes = 0;
        while (j < n && source[j] === '#') {
          hashes += 1;
          j += 1;
        }
        if (source[j] === '"') {
          j += 1;
          const endMarker = '"' + '#'.repeat(hashes);
          const endIdx = source.indexOf(endMarker, j);
          assert.notEqual(endIdx, -1, `${label}:${line}: unterminated raw string`);
          for (let k = j; k < endIdx + endMarker.length; k += 1) {
            if (source[k] === '\n') line += 1;
          }
          i = endIdx + endMarker.length;
          continue;
        }
      }
    }

    // Normal or byte string literal
    if (ch === '"' || (ch === 'b' && next === '"')) {
      if (ch === 'b') i += 1;
      i += 1;
      let closed = false;
      while (i < n) {
        if (source[i] === '\n') line += 1;
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      assert.ok(closed, `${label}:${line}: unterminated string literal`);
      continue;
    }

    // Character literal (distinguish from Rust lifetimes like `'a` or `'static`)
    if (ch === "'") {
      if (source[i + 1] === '\\') {
        const end = source.indexOf("'", i + 2);
        if (end !== -1 && end - i <= 10) {
          i = end + 1;
          continue;
        }
      } else if (source[i + 2] === "'") {
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }

    if (pairs[ch]) {
      stack.push({ open: ch, expected: pairs[ch], line });
    } else if (closing.has(ch)) {
      const top = stack.pop();
      assert.ok(top, `${label}:${line}: unexpected closing '${ch}'`);
      assert.equal(
        top.expected,
        ch,
        `${label}:${line}: mismatched '${ch}' (expected '${top.expected}' for '${top.open}' from line ${top.line})`
      );
    }

    i += 1;
  }

  assert.equal(
    stack.length,
    0,
    `${label}: unclosed delimiter(s): ${stack.map((s) => `${s.open}@L${s.line}`).join(', ')}`
  );
}

test('required desktop shell files exist and remain outside agy-max JS bundle', () => {
  for (const rel of REQUIRED_FILES) {
    assert.ok(existsSync(join(SHELL_DIR, rel)), `missing required file: extras/pet-shell/${rel}`);
  }
  assert.equal(
    PACKAGE_ITEMS.includes('extras'),
    false,
    'extras/ must remain excluded from lib/package.mjs PACKAGE_ITEMS'
  );
});

test('tauri.conf.json satisfies Tauri v2 schema and security constraints', () => {
  const conf = JSON.parse(readShellFile('src-tauri/tauri.conf.json'));

  assert.equal(conf.$schema, 'https://schema.tauri.app/config/2');
  assert.equal(typeof conf.productName, 'string');
  assert.ok(conf.productName.length > 0);
  assert.match(conf.version, /^\d+\.\d+\.\d+/);
  assert.match(conf.identifier, /^[a-z0-9.-]+$/i);

  assert.equal(conf.build?.frontendDist, 'http://127.0.0.1');
  assert.equal(conf.app?.withGlobalTauri, true);
  assert.equal(conf.app?.macOSPrivateApi, true);
  assert.ok(Array.isArray(conf.app?.windows));
  assert.ok(conf.app?.security?.capabilities?.includes('default'));

  const csp = String(conf.app?.security?.csp || '');
  assert.match(csp, /127\.0\.0\.1:\*/);
  assert.match(csp, /ipc:\s+http:\/\/ipc\.localhost/);
  assert.doesNotMatch(csp, /https?:\/\/(?!(?:127\.0\.0\.1|ipc\.localhost))/i);
  assert.equal(conf.bundle?.active, false);
});

test('capabilities/default.json scopes least-privilege loopback IPC to pet, chat, and notify', () => {
  const cap = JSON.parse(readShellFile('src-tauri/capabilities/default.json'));

  assert.equal(cap.identifier, 'default');
  assert.deepEqual(cap.windows, ['pet', 'chat', 'notify']);
  assert.equal(cap.local, false);

  const remoteUrls = cap.remote?.urls || [];
  assert.ok(remoteUrls.includes('http://127.0.0.1:*/*'));
  for (const u of remoteUrls) {
    assert.match(u, /^http:\/\/127\.0\.0\.1(?::\*)?\//, `non-loopback capability url rejected: ${u}`);
  }

  const perms = new Set(cap.permissions || []);
  assert.ok(perms.has('core:default'));
  assert.ok(perms.has('core:window:allow-start-dragging'));
  assert.ok(perms.has('core:window:allow-set-ignore-cursor-events'));
  for (const p of perms) {
    assert.doesNotMatch(p, /^(?:shell|fs|process|http):/i, `overly broad capability permission: ${p}`);
  }
});

test('Cargo.toml keeps lean Tauri v2 dependencies and matches macOS/tray config', () => {
  const toml = readShellFile('src-tauri/Cargo.toml');

  assert.match(toml, /\[package\]/);
  assert.match(toml, /name\s*=\s*"agy-pet-shell"/);
  assert.match(toml, /edition\s*=\s*"2021"/);
  assert.match(toml, /\[lib\][\s\S]*?name\s*=\s*"agy_pet_shell_lib"/);

  assert.match(toml, /\[build-dependencies\][\s\S]*?tauri-build\s*=\s*\{\s*version\s*=\s*"2"/);
  assert.match(toml, /tauri\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[[^\]]*"tray-icon"[^\]]*\]/);
  assert.match(toml, /tauri\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[[^\]]*"macos-private-api"[^\]]*\]/);
  assert.match(toml, /serde\s*=\s*\{\s*version\s*=\s*"1",\s*features\s*=\s*\["derive"\]\s*\}/);
  assert.match(toml, /serde_json\s*=\s*"1"/);
  assert.match(toml, /tauri-plugin-global-shortcut\s*=\s*"2"/);

  // macOS AppKit bindings gated strictly under target_os = "macos"
  assert.match(toml, /\[target\.'cfg\(target_os = "macos"\)'\.dependencies\]/);
  assert.match(toml, /objc2\s*=\s*"0\.6"/);
  assert.match(toml, /objc2-app-kit\s*=\s*\{\s*version\s*=\s*"0\.3"/);
  assert.match(toml, /objc2-foundation\s*=\s*\{\s*version\s*=\s*"0\.3",[^\n]*"NSEnumerator"[^\n]*"NSObject"/);

  // Zero heavy runtime bloat
  for (const bloated of ['reqwest', 'tokio', 'hyper', 'openssl', 'cocoa']) {
    assert.doesNotMatch(
      toml,
      new RegExp(`^\\s*${bloated}\\s*=`, 'm'),
      `unexpected heavy/legacy crate in Cargo.toml: ${bloated}`
    );
  }
});

test('Rust sources have balanced syntax, required features, and zero command injection', () => {
  const rustFiles = [
    'src-tauri/build.rs',
    'src-tauri/src/main.rs',
    'src-tauri/src/lib.rs',
    'src-tauri/src/bridge.rs',
    'src-tauri/src/macos_panel.rs',
  ];

  for (const rel of rustFiles) {
    const src = readShellFile(rel);
    checkRustDelimiters(src, rel);
    assert.deepEqual(scanSuspiciousUnicode(src), [], `suspicious unicode found in ${rel}`);
    // Guard against shell command injection vectors
    assert.doesNotMatch(src, /Command::new\(\s*"(?:sh|bash|zsh|cmd|cmd\.exe|powershell|pwsh)"\s*\)/i);
  }

  const buildRs = readShellFile('src-tauri/build.rs');
  assert.match(buildRs, /tauri_build::build\(\)/);

  const mainRs = readShellFile('src-tauri/src/main.rs');
  assert.match(mainRs, /windows_subsystem\s*=\s*"windows"/);
  assert.match(mainRs, /agy_pet_shell_lib::run\(\)/);

  const bridgeRs = readShellFile('src-tauri/src/bridge.rs');
  assert.match(bridgeRs, /pet-bridge\.json/);
  assert.match(bridgeRs, /--bridge-file/);
  assert.match(bridgeRs, /AGY_PET_BRIDGE_FILE/);
  assert.match(bridgeRs, /--parent-pid/);
  assert.match(bridgeRs, /GET \/api\/events\?client=shell HTTP\/1\.1/);
  assert.match(bridgeRs, /X-Pet-Shell:\s*1/);
  assert.match(bridgeRs, /\/api\/shell\/command/);
  assert.match(bridgeRs, /\/api\/pet\/visibility/);
  assert.match(bridgeRs, /ChunkedBodyReader/);
  assert.match(bridgeRs, /refusing non-loopback bridge host/);
  assert.match(bridgeRs, /OpenProcess/);
  assert.match(bridgeRs, /fn kill\(pid: i32, sig: i32\)/);

  const macosRs = readShellFile('src-tauri/src/macos_panel.rs');
  assert.match(macosRs, /#\[cfg\(target_os = "macos"\)\]/);
  assert.match(macosRs, /ActivationPolicy::Accessory/);
  assert.match(macosRs, /NSWindowCollectionBehavior::CanJoinAllSpaces/);
  assert.match(macosRs, /NSWindowCollectionBehavior::FullScreenAuxiliary/);
  assert.match(macosRs, /isKindOfClass\(NSPanel::class\(\)\)/);
  assert.match(macosRs, /NSWindowStyleMask::NonactivatingPanel/);
  assert.match(macosRs, /NSFloatingWindowLevel/);
  assert.match(macosRs, /orderFrontRegardless/);
  assert.match(macosRs, /pub fn activate_antigravity_app\(/);
  assert.match(macosRs, /processIdentifier\(\)\s*==\s*self_pid/);

  const libRs = readShellFile('src-tauri/src/lib.rs');
  // Three decoupled windows + routes
  assert.match(libRs, /PET_WINDOW_LABEL:\s*&str\s*=\s*"pet"/);
  assert.match(libRs, /CHAT_WINDOW_LABEL:\s*&str\s*=\s*"chat"/);
  assert.match(libRs, /NOTIFY_WINDOW_LABEL:\s*&str\s*=\s*"notify"/);
  assert.match(libRs, /parse_window_url\(&info,\s*"\/pet"\)/);
  assert.match(libRs, /parse_window_url\(&info,\s*"\/chat"\)/);
  assert.match(libRs, /parse_window_url\(&info,\s*"\/notify"\)/);

  // Passthrough + cursor re-entry watcher + 0-GPU destroy on hide + keep alive on ExitRequested
  assert.match(libRs, /fn set_pet_passthrough\(/);
  assert.match(libRs, /set_ignore_cursor_events\(passthrough\)/);
  assert.match(libRs, /fn spawn_pet_passthrough_watcher\(/);
  assert.match(libRs, /cursor_position\(\)/);
  assert.match(libRs, /pet_passthrough\.store\(false/);
  assert.match(libRs, /fn hide_pet_window[\s\S]*?win\.destroy\(\)/);
  assert.match(libRs, /RunEvent::ExitRequested[\s\S]*?api\.prevent_exit\(\)/);

  // Bottom-right work_area positioning & non-focus-stealing notify
  assert.match(libRs, /monitor\.work_area\(\)/);
  assert.match(libRs, /\.focused\(false\)/);
  assert.match(libRs, /\.skip_taskbar\(true\)/);
  assert.match(libRs, /\.always_on_top\(true\)/);
  assert.match(libRs, /\.transparent\(true\)/);
  assert.match(libRs, /\.decorations\(false\)/);

  // Global shortcut & tray menu items & cross-module SSE actions
  assert.match(libRs, /CmdOrCtrl\+Shift\+B/);
  assert.match(libRs, /显示\/隐藏 3D 宠物/);
  assert.match(libRs, /打开独立对话框/);
  assert.match(libRs, /静音通知/);
  assert.match(libRs, /"退出"/);
  assert.match(libRs, /"dismiss_notify"/);
  assert.match(libRs, /"toggle_notify_mute"/);
  assert.match(libRs, /"pause_notify"/);
  assert.match(libRs, /"resume_notify"/);

  // Verify every #[tauri::command] function is registered in generate_handler!
  const commandNames = [...libRs.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/g)]
    .map((m) => m[1]);
  assert.ok(commandNames.includes('set_pet_passthrough'));
  assert.ok(commandNames.includes('activate_antigravity_app'));
  const handlerBlock = libRs.match(/tauri::generate_handler!\[([\s\S]*?)\]/);
  assert.ok(handlerBlock, 'missing tauri::generate_handler! macro');
  for (const cmd of commandNames) {
    assert.match(
      handlerBlock[1],
      new RegExp(`\\b${cmd}\\b`),
      `#[tauri::command] '${cmd}' is not registered in tauri::generate_handler!`
    );
  }
});

test('workflow.yml passes repository security audit and covers Win x64 + macOS arm64/x64 ad-hoc signing', () => {
  const yaml = readShellFile('workflow.yml');

  // Must pass agy-max security-check workflow auditor cleanly
  const issues = auditWorkflowContent('extras/pet-shell/workflow.yml', yaml);
  assert.deepEqual(issues, [], `workflow.yml failed security audit: ${JSON.stringify(issues)}`);
  assert.deepEqual(scanSuspiciousUnicode(yaml), []);

  // Platform build targets
  assert.match(yaml, /x86_64-pc-windows-msvc/);
  assert.match(yaml, /aarch64-apple-darwin/);
  assert.match(yaml, /x86_64-apple-darwin/);

  // Free ad-hoc macOS signing + LSUIElement + SHA-256 checksums
  assert.match(yaml, /codesign --force --deep --sign -/);
  assert.match(yaml, /<key>LSUIElement<\/key>\s*<true\/>/);
  assert.match(yaml, /SHA256SUMS\.txt/);
  assert.match(yaml, /Get-FileHash -Algorithm SHA256/);
  assert.match(yaml, /shasum -a 256/);

  // No paid signing certificate secrets required
  assert.doesNotMatch(yaml, /APPLE_CERTIFICATE|APPLE_SIGNING_IDENTITY|WINDOWS_CERT/i);
});

test('optional cargo check runs when Rust toolchain is installed', (t) => {
  const probe = spawnSync(process.platform === 'win32' ? 'cargo.exe' : 'cargo', ['--version'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (probe.error || probe.status !== 0) {
    t.diagnostic('Rust/Cargo toolchain is not installed on this machine — skipping `cargo check`.');
    return;
  }

  t.diagnostic(`Detected ${probe.stdout.trim()} — running cargo check`);
  const out = execFileSync(
    process.platform === 'win32' ? 'cargo.exe' : 'cargo',
    ['check', '--manifest-path', join(SRC_TAURI, 'Cargo.toml')],
    { cwd: REPO_ROOT, encoding: 'utf8', stdio: 'pipe' }
  );
  assert.equal(typeof out, 'string');
});
