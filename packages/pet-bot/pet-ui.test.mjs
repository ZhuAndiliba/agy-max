import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(__dirname, 'ui');

const EXPECTED_FILES = [
  'shared.css',
  'pet-3d.html',
  'pet-3d.js',
  'chat.html',
  'chat.js',
  'notify.html',
  'notify.js',
];

const JS_FILES = ['pet-3d.js', 'chat.js', 'notify.js'];
const HTML_FILES = ['pet-3d.html', 'chat.html', 'notify.html'];

function readUi(name) {
  return readFileSync(join(UI_DIR, name), 'utf8');
}

function loadCoreInSandbox(jsFilename, globalKey) {
  const code = readUi(jsFilename);
  const sandbox = {
    globalThis: null,
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Float32Array,
    Uint16Array,
    encodeURIComponent,
  };
  sandbox.globalThis = sandbox;
  const script = new vm.Script(code, { filename: jsFilename });
  script.runInNewContext(sandbox);
  assert.ok(sandbox[globalKey], `Expected ${jsFilename} to expose globalThis.${globalKey}`);
  return sandbox[globalKey];
}

describe('pet-bot offline UI assets & syntax', () => {
  it('includes all required HTML, CSS, and JS files', () => {
    for (const file of EXPECTED_FILES) {
      const fullPath = join(UI_DIR, file);
      assert.equal(existsSync(fullPath), true, `Missing UI file: ${file}`);
      const content = readFileSync(fullPath, 'utf8');
      assert.ok(content.trim().length > 100, `Expected non-trivial content in ${file}`);
    }
  });

  it('validates all JS files with both vm.Script and node --check', () => {
    for (const file of JS_FILES) {
      const fullPath = join(UI_DIR, file);
      const code = readFileSync(fullPath, 'utf8');
      assert.doesNotThrow(() => new vm.Script(code, { filename: file }), `vm.Script failed on ${file}`);
      assert.doesNotThrow(() => {
        execFileSync(process.execPath, ['--check', fullPath], { stdio: 'pipe' });
      }, `node --check failed on ${file}`);
    }
  });

  it('contains zero external HTTP/HTTPS CDN URLs across all UI files', () => {
    const externalUrlRe = /\bhttps?:\/\/|\/\/cdn\.|@import\s+url\s*\(\s*['"]?https?:/i;
    for (const file of EXPECTED_FILES) {
      const content = readUi(file);
      assert.equal(
        externalUrlRe.test(content),
        false,
        `Found forbidden external URL pattern in ${file}`
      );
    }
  });

  it('links only local /assets/ resources in HTML pages and supports light/dark themes', () => {
    const css = readUi('shared.css');
    assert.match(css, /prefers-color-scheme:\s*dark/);
    assert.match(css, /\[data-theme="dark"\]/);

    const expectedScripts = {
      'pet-3d.html': '/assets/pet-3d.js',
      'chat.html': '/assets/chat.js',
      'notify.html': '/assets/notify.js',
    };
    for (const htmlFile of HTML_FILES) {
      const html = readUi(htmlFile);
      assert.match(html, /href="\/assets\/shared\.css"/, `${htmlFile} must load /assets/shared.css`);
      assert.ok(
        html.includes(`src="${expectedScripts[htmlFile]}"`),
        `${htmlFile} must load ${expectedScripts[htmlFile]}`
      );
    }
  });

  it('enforces XSS hygiene across all UI scripts', () => {
    const petJs = readUi('pet-3d.js');
    const notifyJs = readUi('notify.js');
    const chatJs = readUi('chat.js');

    assert.equal(petJs.includes('innerHTML'), false, 'pet-3d.js must not use innerHTML');
    assert.equal(notifyJs.includes('innerHTML'), false, 'notify.js must not use innerHTML');

    // Only safe markdown renderer may assign innerHTML in chat.js
    const innerHtmlLines = chatJs
      .split(/\r?\n/)
      .filter((line) => line.includes('innerHTML'));
    assert.equal(innerHtmlLines.length, 1);
    assert.match(innerHtmlLines[0], /renderSafeMarkdown\(/);
  });

  it('wires auth tokens, SSE streams, and Tauri/browser overlay hooks', () => {
    const petJs = readUi('pet-3d.js');
    const chatJs = readUi('chat.js');
    const notifyJs = readUi('notify.js');

    for (const [name, src] of [['pet-3d.js', petJs], ['chat.js', chatJs], ['notify.js', notifyJs]]) {
      assert.match(src, /__PET_BRIDGE_TOKEN__/, `${name} should support window.__PET_BRIDGE_TOKEN__`);
      assert.match(src, /Authorization/, `${name} should send Authorization header`);
      assert.match(src, /EventSource/, `${name} should connect SSE`);
      assert.match(src, /\/api\/events\?token=/, `${name} should pass token to /api/events`);
    }

    // 3D pet specific hooks
    assert.match(petJs, /window\.__petHitTest\s*=/);
    assert.match(petJs, /set_pet_passthrough/);
    assert.match(petJs, /visibilitychange/);
    assert.match(petJs, /cancelAnimationFrame/);
    assert.match(petJs, /startDragging/);
    assert.match(petJs, /open_chat/);
    assert.equal(petJs.includes('open_workspace'), false, 'pet-3d.js should not expose workspace directory action');
  });
});

describe('pet-3d core math, 6 states, hit-testing, and 0-GPU pause', () => {
  const core = loadCoreInSandbox('pet-3d.js', '__pet3dCore');

  it('supports all 6 live states with low-power FPS throttling', () => {
    assert.deepEqual([...core.VALID_STATES], ['idle', 'working', 'thinking', 'waiting', 'alert', 'happy']);
    assert.equal(core.computeFrameBudget('idle').fps, 20);
    assert.equal(core.computeFrameBudget('working').fps, 30);
    assert.equal(core.computeFrameBudget('thinking').fps, 30);
    assert.equal(core.computeFrameBudget('waiting').fps, 60);
    assert.equal(core.computeFrameBudget('alert').fps, 60);
    assert.equal(core.computeFrameBudget('happy').fps, 60);

    // State alias normalization + timed temporary emote revert
    const sm = core.createPetStateMachine('idle');
    assert.equal(sm.setState('busy'), 'working');
    assert.equal(sm.setState('happy', { durationMs: 2000, now: 1000 }), 'happy');
    assert.equal(sm.getState(2500), 'happy');
    assert.equal(sm.getState(3100), 'working');

    // Regression: notify emote prefers mood and maps warn/warning/waiting -> waiting
    assert.equal(core.resolveNotifyEmote({ severity: 'warn', mood: 'waiting' }), 'waiting');
    assert.equal(core.resolveNotifyEmote({ severity: 'warn' }), 'waiting');
    assert.equal(core.resolveNotifyEmote({ severity: 'warning' }), 'waiting');
    assert.equal(core.resolveNotifyEmote({ severity: 'error' }), 'alert');
    assert.equal(core.resolveNotifyEmote({ severity: 'info', mood: 'thinking' }), 'thinking');
  });

  it('pauses render loop immediately when hidden or pet visibility is false (0 GPU)', () => {
    assert.equal(core.shouldRenderLoopRun({ documentHidden: false, petVisible: true }), true);
    assert.equal(core.shouldRenderLoopRun({ documentHidden: true, petVisible: true }), false);
    assert.equal(core.shouldRenderLoopRun({ documentHidden: false, petVisible: false }), false);
    assert.equal(core.shouldRenderLoopRun({ documentHidden: false, petVisible: true, disposed: true }), false);
  });

  it('generates valid voxel puppy 3D geometry, upgraded animations, scaling, and state-specific props', () => {
    const meshes = core.buildPetMeshes();
    const requiredMeshes = ['voxelBox', 'voxelPyramid', 'shadow', 'holoDeck', 'holoKey', 'orb', 'ring', 'sparkle'];
    assert.deepEqual(Object.keys(meshes).sort(), [...requiredMeshes].sort(), 'only voxel puppy and state prop meshes should exist (no fox meshes)');
    for (const key of requiredMeshes) {
      const geo = meshes[key];
      assert.ok(geo, `Missing mesh ${key}`);
      assert.ok(geo.positions.length >= 9 && geo.positions.length % 3 === 0);
      assert.equal(geo.normals.length, geo.positions.length);
      assert.ok(geo.indices.length >= 3 && geo.indices.length % 3 === 0);
      for (let i = 0; i < geo.positions.length; i++) {
        assert.equal(Number.isFinite(geo.positions[i]), true, `Non-finite vertex in ${key}`);
      }
    }

    // Spirit fox skin must be completely removed
    const petHtml = readUi('pet-3d.html');
    const petJs = readUi('pet-3d.js');
    assert.equal(/灵狐|toggle_skin|set_skin/.test(petHtml + petJs), false, 'fox skin controls and code should be removed');

    // Scale normalization and clamping
    assert.equal(core.MIN_PET_SCALE, 0.6);
    assert.equal(core.MAX_PET_SCALE, 1.4);
    assert.equal(core.DEFAULT_PET_SCALE, 1.0);
    assert.equal(core.normalizePetScale(0.2), 0.6);
    assert.equal(core.normalizePetScale(2.5), 1.4);
    assert.equal(core.normalizePetScale(1.156), 1.16);
    assert.equal(core.normalizePetScale('bad'), 1.0);

    // Default scene renders voxel Shiba puppy with voxelBox body & voxelPyramid ears
    const dogScene = core.evaluatePetScene('idle', 1.25);
    assert.ok(dogScene.some((item) => item.mesh === 'voxelBox'), 'puppy should use voxelBox meshes');
    assert.ok(dogScene.some((item) => item.mesh === 'voxelPyramid'), 'puppy should use voxelPyramid ears');
    assert.equal(dogScene.some((item) => item.mesh === 'head' || item.mesh === 'halo'), false, 'fox meshes must not appear');

    // Scaling changes draw matrix scale cleanly
    const smallScene = core.evaluatePetScene('idle', 1.25, { scale: 0.6 });
    const bigScene = core.evaluatePetScene('idle', 1.25, { scale: 1.4 });
    const shadowSmallScaleX = Math.hypot(smallScene[0].matrix[0], smallScene[0].matrix[1], smallScene[0].matrix[2]);
    const shadowBigScaleX = Math.hypot(bigScene[0].matrix[0], bigScene[0].matrix[1], bigScene[0].matrix[2]);
    assert.ok(shadowBigScaleX > shadowSmallScaleX * 2.0, 'larger scale should proportionally enlarge rendered puppy');

    // Expressive per-state poses & smooth state transition blending
    const happyPose = core.computePuppyPose('happy', 0.4);
    assert.equal(happyPose.eyeMode, 1, 'happy state should use ^ ^ smiling eyes');
    assert.equal(happyPose.tongueOut, 1, 'happy state should show cute pink tongue');
    const alertPose = core.computePuppyPose('alert', 0.4);
    assert.equal(alertPose.eyeMode, 2, 'alert state should use wide startled eyes');
    assert.equal(alertPose.mouthStyle, 2, 'alert state should use surprised mouth');
    const thinkPose = core.computePuppyPose('thinking', 0.4);
    assert.ok(thinkPose.browLY > thinkPose.browRY, 'thinking state should animate asymmetric Shiba brows');
    const patPose = core.computePuppyPose('idle', 0.4, { patBoost: 0.8 });
    assert.equal(patPose.eyeMode, 1, 'patting the puppy should flash happy eyes');
    const blendedScene = core.evaluatePetScene('happy', 1.25, { prevState: 'idle', transition: 0.5 });
    assert.ok(blendedScene.length > 20, 'blended transition scene should evaluate cleanly');

    const workingScene = core.evaluatePetScene('working', 1.25);
    assert.ok(workingScene.some((item) => item.mesh === 'holoDeck'), 'working state should render holographic keyboard');

    const thinkingScene = core.evaluatePetScene('thinking', 1.25);
    assert.equal(thinkingScene.filter((item) => item.mesh === 'orb').length, 3, 'thinking state should render 3 orbiting thought orbs');

    const waitingScene = core.evaluatePetScene('waiting', 1.25);
    assert.ok(waitingScene.some((item) => item.mesh === 'ring'), 'waiting state should render attention halo ring');

    const alertScene = core.evaluatePetScene('alert', 1.25);
    assert.ok(alertScene.some((item) => item.mesh === 'ring'), 'alert state should render warning ring');

    const happyScene = core.evaluatePetScene('happy', 1.25);
    assert.ok(happyScene.filter((item) => item.mesh === 'sparkle').length >= 5, 'happy state should render sparkle burst');
  });

  it('projects 3D points and performs accurate click-through hit testing', () => {
    const proj = core.mat4Perspective((40 * Math.PI) / 180, 1, 0.2, 20);
    const view = core.mat4Compose({ pos: [0, 0, -5] });
    const vp = core.mat4Multiply(proj, view);
    const center = core.projectPoint([0, 0, 0], vp, 300, 300);
    assert.equal(center.visible, true);
    assert.ok(Math.abs(center.x - 150) < 1);
    assert.ok(Math.abs(center.y - 150) < 1);

    const bounds = core.computePetScreenBounds(300, 300);
    assert.equal(core.hitTestPet(bounds.cx, bounds.cy, { petBounds: bounds }), true);
    assert.equal(core.hitTestPet(4, 4, { petBounds: bounds }), false);
    const smallBounds = core.computePetScreenBounds(300, 300, { radiusScale: 0.6 });
    const largeBounds = core.computePetScreenBounds(300, 300, { radiusScale: 1.4 });
    assert.ok(smallBounds.rx < bounds.rx && bounds.rx < largeBounds.rx, 'hit bounds rx should scale with petScale');
    assert.ok(smallBounds.ry < bounds.ry && bounds.ry < largeBounds.ry, 'hit bounds ry should scale with petScale');
    assert.equal(
      core.hitTestPet(20, 20, {
        petBounds: bounds,
        bubbleRect: { left: 10, top: 10, right: 120, bottom: 50, width: 110, height: 40 },
      }),
      true
    );
    assert.equal(core.hitTestPet(4, 4, { petBounds: bounds, dragging: true }), true);
  });
});

describe('chat UI safe markdown, XSS defense, and multi-window normalization', () => {
  const core = loadCoreInSandbox('chat.js', '__petChatCore');

  it('escapes HTML and blocks XSS vectors in renderSafeMarkdown', () => {
    const xssPayload = [
      '<script>alert("xss")</script>',
      '<img src=x onerror="alert(1)">',
      '"><svg onload=alert(2)>',
      '[click me](javascript:alert(3))',
      '[bad data](data:text/html,<script>alert(4)</script>)',
      '[spoof](https://x.example/`foo`)',
      '\u0000CODE0\u0000 \u0000BLOCK0\u0000 `real`',
    ].join('\n');

    const rendered = core.renderSafeMarkdown(xssPayload);
    // Every HTML tag from untrusted input must be escaped, never live DOM elements
    assert.equal(/<script\b/i.test(rendered), false);
    assert.equal(/<img\b/i.test(rendered), false);
    assert.equal(/<svg\b/i.test(rendered), false);
    assert.equal(/<a\b[^>]*href=["']\s*(?:javascript|data|vbscript):/i.test(rendered), false);
    assert.equal(/<a\b[^>]*href=["'][^"']*<code>/i.test(rendered), false);
    assert.equal(/javascript:/i.test(rendered), false);
    assert.equal(/data:text\/html/i.test(rendered), false);
    assert.equal(rendered.includes('\u0000'), false);
    assert.match(rendered, /&lt;script&gt;/);
    assert.match(rendered, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    assert.match(rendered, /click me/);
    assert.match(rendered, /spoof/);
    assert.match(rendered, /<code>real<\/code>/);
  });

  it('renders safe markdown formatting cleanly', () => {
    const md = '**旺财** 已完成 *巡检*，运行 `npm test`：\n\n- 窗口 A 正常\n- 窗口 B 等待回复\n\n```js\nconst ok = 1 < 2;\n```';
    const html = core.renderSafeMarkdown(md);
    assert.match(html, /<strong>旺财<\/strong>/);
    assert.match(html, /<em>巡检<\/em>/);
    assert.match(html, /<code>npm test<\/code>/);
    assert.match(html, /<ul><li>窗口 A 正常<\/li><li>窗口 B 等待回复<\/li><\/ul>/);
    assert.match(html, /<pre><code>const ok = 1 &lt; 2;<\/code><\/pre>/);
  });

  it('strips [next-button:...] reply suggestion markers cleanly', () => {
    assert.equal(
      core.stripReplySuggestions('来啦来啦！🐶\n\n[next-button:巡检窗口] [next-button:记个提醒]'),
      '来啦来啦！🐶'
    );
    assert.equal(
      core.stripReplySuggestions('还在输出 [next-button:半截标签'),
      '还在输出'
    );
  });

  it('normalizes only connected local, SSH, WSL, and Colab windows and filters out disconnected ones', () => {
    const normalized = core.normalizeWindowsPayload({
      windows: [
        { id: 'w1', title: 'agy-max', conversations: [{ cascadeId: 'c1', title: 'UI', status: 'running' }] },
        { id: 'w2', host: 'gpu-box', label: 'GPU Box', hostType: 'ssh', open: false, conversations: [{ cascadeId: 'c2', title: 'Train', attentionState: 'waiting' }] },
        { id: 'w2b', host: 'dev-ssh', label: 'Dev SSH', hostType: 'ssh', open: true, connected: true, conversations: [{ cascadeId: 'c2b', title: 'Train', attentionState: 'waiting' }] },
        { id: 'w3', host: 'Ubuntu-24.04', kind: 'wsl', status: 'unread', open: true },
        { id: 'w4', host: 'colab-a100', runtime: 'colab', status: 'idle' },
        { id: 'w5', host: 'offline-colab', runtime: 'colab', connected: false, status: 'idle' },
      ],
    });

    assert.equal(normalized.length, 4);
    assert.equal(normalized[0].hostLabel, '本机');
    assert.equal(normalized[0].status, 'running');
    assert.equal(normalized[0].connected, true);
    assert.equal(normalized[1].hostLabel, 'SSH');
    assert.equal(normalized[1].title, 'Dev SSH');
    assert.equal(normalized[1].connected, true);
    assert.equal(normalized[1].status, 'waiting');
    assert.equal(normalized[2].hostLabel, 'WSL');
    assert.equal(normalized[2].connected, true);
    assert.equal(normalized[2].status, 'unread');
    assert.equal(normalized[3].hostLabel, 'Colab');
    assert.equal(normalized[3].status, 'idle');
    assert.equal(normalized.some((w) => w.host === 'gpu-box' || w.host === 'offline-colab'), false);
  });

  it('formats auth headers and encoded SSE URLs', () => {
    const headers = core.buildAuthHeaders('sec+ret/123');
    assert.equal(headers.Authorization, 'Bearer sec+ret/123');
    assert.equal(core.buildEventsUrl('sec+ret/123'), '/api/events?token=sec%2Bret%2F123');
  });

  it('builds deduplicated model selector options including live Antigravity models and custom values', () => {
    const built = core.buildModelOptions('my-custom-model', [
      { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh' },
      { label: 'Duplicate Neon', modelId: 'gemini-4-neon-xhigh' },
      { label: 'Claude Sonnet 5.5', modelId: 'claude-sonnet-5-5' },
    ]);
    assert.equal(built.selected, 'my-custom-model');
    assert.ok(built.items.some((i) => i.value === 'flash_lite'));
    assert.ok(built.items.some((i) => i.value === 'gemini-4-neon-xhigh' && i.label === 'Gemini 4 Neon (XHigh)'));
    assert.equal(built.items.filter((i) => i.value === 'gemini-4-neon-xhigh').length, 1);
    assert.ok(built.items.some((i) => i.value === 'my-custom-model' && i.label.includes('自定义')));
  });
});

describe('notify overlay queue limits, hover pause, badges, and reply routing', () => {
  const core = loadCoreInSandbox('notify.js', '__petNotifyCore');

  it('caps visible notification cards at 3 and promotes queued overflow on dismiss', () => {
    const q = core.createNotificationQueue({ maxVisible: 3 });
    for (let i = 1; i <= 5; i++) {
      q.push({ id: `n-${i}`, title: `Notice ${i}`, durationMs: 10000 }, 1000 + i * 10);
    }

    const snap1 = q.snapshot();
    assert.equal(snap1.visible.length, 3);
    assert.equal(snap1.overflowCount, 2);
    assert.deepEqual([...snap1.visible.map((c) => c.id)], ['n-3', 'n-4', 'n-5']);

    // Deduplicate existing id without growing stack
    q.push({ id: 'n-5', title: 'Notice 5 Updated', durationMs: 10000 }, 1200);
    assert.equal(q.snapshot().visible.length, 3);
    assert.equal(q.snapshot().visible.find((c) => c.id === 'n-5').title, 'Notice 5 Updated');

    // Dismiss one -> overflow promotes into 3rd slot
    const afterDismiss = q.dismiss('n-4', 1300);
    assert.equal(afterDismiss.removed, true);
    assert.equal(afterDismiss.visible.length, 3);
    assert.equal(afterDismiss.overflowCount, 1);
  });

  it('pauses auto-dismiss timer on hover/focus and resumes cleanly', () => {
    const q = core.createNotificationQueue({ maxVisible: 3 });
    q.push({ id: 'card-1', title: 'Wait', durationMs: 5000 }, 1000);

    // Advance 2000ms -> 3000ms left
    q.tick(3000);
    assert.equal(q.snapshot().visible[0].remainingMs, 3000);

    // Hover at t=3000 -> stays paused even at t=15000
    q.setHover('card-1', true, 3000);
    const duringHover = q.tick(15000);
    assert.equal(duringHover.expiredIds.length, 0);
    assert.equal(q.snapshot().visible[0].remainingMs, 3000);

    // Focus also keeps paused even if mouse leaves
    q.setFocus('card-1', true, 15000);
    q.setHover('card-1', false, 15500);
    assert.equal(q.tick(25000).expiredIds.length, 0);

    // Unfocus at t=25000, advance 3100ms -> expires
    q.setFocus('card-1', false, 25000);
    const expired = q.tick(28100);
    assert.deepEqual([...expired.expiredIds], ['card-1']);
    assert.equal(expired.remaining, 0);
  });

  it('classifies host badges and resolves quick-reply targets correctly', () => {
    assert.equal(core.classifyHostBadge({ hostType: 'local', windowTitle: 'agy-max' }).label, '本机');
    assert.equal(core.classifyHostBadge({ host: 'prod-1', hostType: 'ssh' }).label, 'SSH');
    assert.equal(core.classifyHostBadge({ host: 'Ubuntu', hostType: 'wsl' }).label, 'WSL');
    assert.equal(core.classifyHostBadge({ host: 't4-gpu', hostType: 'colab' }).label, 'Colab');

    const convReply = core.resolveReplyTarget({ cascadeId: 'cas-99', host: 'prod-1', targetId: 't-1' });
    assert.equal(convReply.endpoint, '/api/conversations/send');
    assert.deepEqual({ ...convReply.buildPayload('continue') }, {
      cascadeId: 'cas-99',
      targetId: 't-1',
      host: 'prod-1',
      text: 'continue',
    });

    const petReply = core.resolveReplyTarget({ host: '' });
    assert.equal(petReply.endpoint, '/api/pet/chat');
    assert.deepEqual({ ...petReply.buildPayload('hello') }, { text: 'hello' });
  });

  it('selects newest notifications from newest-first bridge list, blocks zombie resurrection, and honors waiting mood', () => {
    // Bridge unshifts newest first: [n5 (500), n4 (400), n3 (300), n2 (200), n1 (100)]
    const bridgeList = [
      { id: 'n5', title: 'Newest 5', ts: 500 },
      { id: 'n4', title: 'Newer 4', ts: 400 },
      { id: 'n3', title: 'Mid 3', ts: 300 },
      { id: 'n2', title: 'Old 2', ts: 200 },
      { id: 'n1', title: 'Oldest 1', ts: 100 },
    ];

    const selected = core.selectNewestNotifications(bridgeList, { maxCount: 3 });
    assert.deepEqual([...selected.map((n) => n.id)], ['n3', 'n4', 'n5']);

    // Dismissed or already-active notifications are never resurrected on state broadcasts
    const filtered = core.selectNewestNotifications(bridgeList, {
      maxCount: 3,
      dismissedIds: new Set(['n5']),
      activeIds: new Set(['n4']),
    });
    assert.deepEqual([...filtered.map((n) => n.id)], ['n1', 'n2', 'n3']);

    // Waiting mood with warn severity maps to waiting (not alert)
    const waitCard = core.normalizeNotification({ id: 'w1', severity: 'warn', mood: 'waiting', title: 'Waiting' }, 1000);
    assert.equal(waitCard.severity, 'waiting');
    const warnOnlyCard = core.normalizeNotification({ id: 'w2', severity: 'warn', title: 'Warn' }, 1000);
    assert.equal(warnOnlyCard.severity, 'alert');
    const errCard = core.normalizeNotification({ id: 'w3', severity: 'error', mood: 'waiting', title: 'Err' }, 1000);
    assert.equal(errCard.severity, 'alert');
  });
});

describe('HTML structure & 0-GPU runtime pause lifecycle', () => {
  it('renders required controls across pet-3d.html, chat.html, and notify.html', () => {
    const petHtml = readUi('pet-3d.html');
    assert.match(petHtml, /打开对话/);
    assert.match(petHtml, /隐藏小狗/);
    assert.match(petHtml, /暂停提醒/);
    assert.equal(petHtml.includes('open_workspace'), false, 'context menu should not include workspace folder item');

    const chatHtml = readUi('chat.html');
    assert.match(chatHtml, /id="btn-toggle-pet"/);
    assert.match(chatHtml, /id="btn-toggle-notify"/);
    assert.match(chatHtml, /id="drawer-windows"/);
    assert.match(chatHtml, /id="drawer-memory"/);
    assert.match(chatHtml, /id="chat-model-select"/);
    assert.match(chatHtml, /id="new-project-modal"/);
    assert.match(chatHtml, /id="persona-soul"/);
    assert.match(chatHtml, /id="persona-self"/);
    assert.match(chatHtml, /旺财/);
    assert.equal(chatHtml.includes('单 Bot 专属会话'), false, 'chat composer should not include AI jargon hint');
    assert.equal(/MEMORY\.md|LATER\.md|SOUL\.md|SELF\.md|BOT\.md|STYLE\.md/.test(chatHtml), false, 'chat UI should not expose raw markdown filenames');

    const notifyHtml = readUi('notify.html');
    assert.match(notifyHtml, /id="notify-stack"/);
    assert.match(notifyHtml, /旺财/);
  });

  it('cancels requestAnimationFrame immediately on visibilitychange and SSE pet.visible=false', () => {
    const code = readUi('pet-3d.js');
    const docListeners = new Map();
    const winListeners = new Map();
    const esListeners = new Map();
    let nextRafId = 1;
    const activeRafs = new Set();
    let cancelledCount = 0;

    const makeEl = (id) => ({
      id,
      style: {},
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, force) { if (force === undefined ? !this._set.has(c) : force) this._set.add(c); else this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
      addEventListener() {},
      getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
      getContext(kind) {
        if (kind === '2d') {
          return {
            setTransform() {},
            clearRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            closePath() {},
            fill() {},
          };
        }
        return null;
      },
      contains() { return false; },
    });

    const elements = new Map([
      ['pet-canvas', makeEl('pet-canvas')],
      ['pet-speech-bubble', makeEl('pet-speech-bubble')],
      ['pet-speech-name', makeEl('pet-speech-name')],
      ['pet-speech-mood', makeEl('pet-speech-mood')],
      ['pet-speech-text', makeEl('pet-speech-text')],
      ['pet-context-menu', makeEl('pet-context-menu')],
      ['pet-preview-bar', makeEl('pet-preview-bar')],
      ['ctx-toggle-notify-label', makeEl('ctx-toggle-notify-label')],
      ['ctx-scale-value', makeEl('ctx-scale-value')],
      ['ctx-scale-down', makeEl('ctx-scale-down')],
      ['ctx-scale-up', makeEl('ctx-scale-up')],
      ['preview-scale-value', makeEl('preview-scale-value')],
      ['pet-toast', makeEl('pet-toast')],
    ]);

    const fakeDocument = {
      readyState: 'complete',
      hidden: false,
      visibilityState: 'visible',
      body: makeEl('body'),
      documentElement: { setAttribute() {}, getAttribute() { return ''; } },
      getElementById(id) { return elements.get(id) || null; },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    };

    class FakeEventSource {
      constructor(url) {
        this.url = url;
      }
      addEventListener(type, fn) {
        if (!esListeners.has(type)) esListeners.set(type, []);
        esListeners.get(type).push(fn);
      }
      close() {}
    }

    const fakeWindow = {
      location: { search: '?token=test-tok-123' },
      innerWidth: 300,
      innerHeight: 300,
      devicePixelRatio: 1,
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener() {},
      open() {},
    };

    const sandbox = {
      globalThis: null,
      window: fakeWindow,
      document: fakeDocument,
      EventSource: FakeEventSource,
      URLSearchParams,
      performance: { now: () => 1000 },
      fetch: async () => ({ ok: false, json: async () => ({}) }),
      requestAnimationFrame: () => {
        const id = nextRafId++;
        activeRafs.add(id);
        return id;
      },
      cancelAnimationFrame: (id) => {
        if (activeRafs.delete(id)) cancelledCount++;
      },
      setTimeout,
      clearTimeout,
      console,
      Math,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Set,
      Map,
      RegExp,
      Promise,
      Float32Array,
      Uint16Array,
      encodeURIComponent,
    };
    sandbox.globalThis = sandbox;
    new vm.Script(code, { filename: 'pet-3d.js' }).runInNewContext(sandbox);

    assert.equal(fakeWindow.__petRendererStatus().running, true);
    assert.equal(activeRafs.size, 1);

    // 1. Hide document tab -> must immediately cancelAnimationFrame
    fakeDocument.hidden = true;
    fakeDocument.visibilityState = 'hidden';
    for (const fn of docListeners.get('visibilitychange') || []) fn();
    assert.equal(fakeWindow.__petRendererStatus().running, false);
    assert.equal(activeRafs.size, 0);
    assert.equal(cancelledCount, 1);

    // Restore visibility -> resumes loop
    fakeDocument.hidden = false;
    fakeDocument.visibilityState = 'visible';
    for (const fn of docListeners.get('visibilitychange') || []) fn();
    assert.equal(fakeWindow.__petRendererStatus().running, true);
    assert.equal(activeRafs.size, 1);

    // 2. SSE state.pet.visible === false -> must immediately cancelAnimationFrame
    for (const fn of esListeners.get('state') || []) {
      fn({ data: JSON.stringify({ pet: { visible: false } }) });
    }
    assert.equal(fakeWindow.__petRendererStatus().running, false);
    assert.equal(activeRafs.size, 0);
    assert.equal(cancelledCount, 2);

    // Verify toggle_notify_mute SSE command updates context menu label cleanly
    for (const fn of esListeners.get('command') || []) {
      fn({ data: JSON.stringify({ action: 'toggle_notify_mute', muted: true }) });
    }
    assert.equal(elements.get('ctx-toggle-notify-label').textContent, '恢复提醒');
    for (const fn of esListeners.get('command') || []) {
      fn({ data: JSON.stringify({ action: 'toggle_notify_mute', muted: false }) });
    }
    assert.equal(elements.get('ctx-toggle-notify-label').textContent, '暂停提醒');

    // Verify set_scale SSE command and state payload adjust puppy size cleanly
    assert.equal(fakeWindow.__petRendererStatus().scale, 1);
    assert.equal(elements.get('ctx-scale-value').textContent, '100%');
    for (const fn of esListeners.get('command') || []) {
      fn({ data: JSON.stringify({ action: 'set_scale', scale: 1.25 }) });
    }
    assert.equal(fakeWindow.__petRendererStatus().scale, 1.25);
    assert.equal(elements.get('ctx-scale-value').textContent, '125%');
    for (const fn of esListeners.get('state') || []) {
      fn({ data: JSON.stringify({ pet: { scale: 0.7, settings: { petScale: 0.7 } } }) });
    }
    assert.equal(fakeWindow.__petRendererStatus().scale, 0.7);
    assert.equal(elements.get('ctx-scale-value').textContent, '70%');
    assert.equal(elements.get('preview-scale-value').textContent, '70%');

    // Verify window.__petHitTest is exposed and works
    assert.equal(typeof fakeWindow.__petHitTest, 'function');
    assert.equal(fakeWindow.__petHitTest(150, 160), true);
    assert.equal(fakeWindow.__petHitTest(2, 2), false);
  });
});
