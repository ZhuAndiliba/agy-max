(() => {
  'use strict';

  // =========================================================================
  // 1. State Machine & Frame Budget Constants (Exportable for Unit Tests)
  // =========================================================================

  const VALID_STATES = Object.freeze(['idle', 'working', 'thinking', 'waiting', 'alert', 'happy']);
  const VALID_SKINS = Object.freeze(['dog', 'fox']);
  const DEFAULT_SKIN = 'dog';

  function normalizePetSkin(input) {
    const raw = String(input || '').trim().toLowerCase();
    if (raw === 'fox' || raw === 'spirit' || raw === 'spirit-fox' || raw === '灵狐') return 'fox';
    if (raw === 'dog' || raw === 'puppy' || raw === 'shiba' || raw === 'voxel' || raw === 'pixel' || raw === '像素小狗') return 'dog';
    return DEFAULT_SKIN;
  }

  const STATE_META = Object.freeze({
    idle: {
      label: '趴着休息',
      fps: 20,
      accent: [0.16, 0.80, 0.72],
      eye: [0.18, 0.86, 0.78],
      halo: [0.22, 0.85, 0.76],
      rim: [0.35, 0.92, 0.85],
    },
    working: {
      label: '干活中',
      fps: 30,
      accent: [0.14, 0.72, 0.96],
      eye: [0.22, 0.82, 1.00],
      halo: [0.16, 0.76, 0.98],
      rim: [0.30, 0.86, 1.00],
    },
    thinking: {
      label: '琢磨中',
      fps: 30,
      accent: [0.46, 0.50, 0.96],
      eye: [0.56, 0.62, 1.00],
      halo: [0.52, 0.56, 0.98],
      rim: [0.64, 0.68, 1.00],
    },
    waiting: {
      label: '等你回话',
      fps: 60,
      accent: [0.96, 0.70, 0.14],
      eye: [1.00, 0.80, 0.22],
      halo: [0.98, 0.74, 0.16],
      rim: [1.00, 0.84, 0.36],
    },
    alert: {
      label: '有情况！',
      fps: 60,
      accent: [0.94, 0.30, 0.38],
      eye: [1.00, 0.36, 0.36],
      halo: [0.98, 0.42, 0.24],
      rim: [1.00, 0.46, 0.38],
    },
    happy: {
      label: '摇尾巴',
      fps: 60,
      accent: [0.22, 0.86, 0.58],
      eye: [0.98, 0.52, 0.64],
      halo: [1.00, 0.80, 0.32],
      rim: [0.44, 0.96, 0.72],
    },
  });

  function normalizePetState(input) {
    const raw = String(input || '').trim().toLowerCase();
    if (VALID_STATES.includes(raw)) return raw;
    if (raw === 'running' || raw === 'busy' || raw === 'coding' || raw === 'active') return 'working';
    if (raw === 'think' || raw === 'reasoning') return 'thinking';
    if (raw === 'attention' || raw === 'need_input' || raw === 'unread') return 'waiting';
    if (raw === 'error' || raw === 'failed' || raw === 'warn' || raw === 'warning') return 'alert';
    if (raw === 'done' || raw === 'success' || raw === 'celebrate' || raw === 'joy') return 'happy';
    return 'idle';
  }

  function resolveNotifyEmote(data) {
    const explicitMood = String(data?.mood || data?.anim || '').trim();
    if (explicitMood) {
      return normalizePetState(explicitMood);
    }
    const sev = String(data?.severity || data?.level || '').trim().toLowerCase();
    if (sev === 'alert' || sev === 'error' || sev === 'failed') return 'alert';
    if (sev === 'warn' || sev === 'warning' || sev === 'waiting' || sev === 'attention' || sev === 'need_input') return 'waiting';
    return 'happy';
  }

  function computeFrameBudget(stateName) {
    const key = normalizePetState(stateName);
    const fps = STATE_META[key].fps;
    return {
      state: key,
      fps,
      intervalMs: Math.round(1000 / fps),
    };
  }

  function shouldRenderLoopRun({ documentHidden = false, petVisible = true, disposed = false } = {}) {
    return !documentHidden && petVisible !== false && !disposed;
  }

  function createPetStateMachine(initialState = 'idle') {
    let current = normalizePetState(initialState);
    let fallbackState = 'idle';
    let temporaryUntil = 0;

    return {
      getState(now = Date.now()) {
        if (temporaryUntil > 0 && now >= temporaryUntil) {
          current = fallbackState;
          temporaryUntil = 0;
        }
        return current;
      },
      setState(nextState, { durationMs = 0, now = Date.now() } = {}) {
        const normalized = normalizePetState(nextState);
        if (durationMs > 0) {
          if (temporaryUntil === 0) {
            fallbackState = current;
          }
          current = normalized;
          temporaryUntil = now + durationMs;
        } else {
          current = normalized;
          fallbackState = normalized;
          temporaryUntil = 0;
        }
        return current;
      },
      getMeta(now = Date.now()) {
        const key = this.getState(now);
        return { state: key, ...STATE_META[key] };
      },
    };
  }

  // =========================================================================
  // 2. Self-Contained 3D Math (Column-Major Mat4 + Normal Mat3)
  // =========================================================================

  function mat4Identity() {
    const m = new Float32Array(16);
    m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
    return m;
  }

  function mat4Multiply(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) {
      const b0 = b[col * 4];
      const b1 = b[col * 4 + 1];
      const b2 = b[col * 4 + 2];
      const b3 = b[col * 4 + 3];
      out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1 / Math.tan(fovRad / 2);
    const nf = 1 / (near - far);
    const out = new Float32Array(16);
    out[0] = f / Math.max(aspect, 0.001);
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  }

  function mat4Translate(x, y, z) {
    const m = mat4Identity();
    m[12] = x; m[13] = y; m[14] = z;
    return m;
  }

  function mat4Scale(x, y, z) {
    const m = mat4Identity();
    m[0] = x; m[5] = y; m[10] = z;
    return m;
  }

  function mat4RotateX(rad) {
    const m = mat4Identity();
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    m[5] = c; m[6] = s;
    m[9] = -s; m[10] = c;
    return m;
  }

  function mat4RotateY(rad) {
    const m = mat4Identity();
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    m[0] = c; m[2] = -s;
    m[8] = s; m[10] = c;
    return m;
  }

  function mat4RotateZ(rad) {
    const m = mat4Identity();
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    m[0] = c; m[1] = s;
    m[4] = -s; m[5] = c;
    return m;
  }

  function mat4Compose({ pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] } = {}) {
    let m = mat4Translate(pos[0], pos[1], pos[2]);
    if (rot[1]) m = mat4Multiply(m, mat4RotateY(rot[1]));
    if (rot[0]) m = mat4Multiply(m, mat4RotateX(rot[0]));
    if (rot[2]) m = mat4Multiply(m, mat4RotateZ(rot[2]));
    if (scale[0] !== 1 || scale[1] !== 1 || scale[2] !== 1) {
      m = mat4Multiply(m, mat4Scale(scale[0], scale[1], scale[2]));
    }
    return m;
  }

  function mat3NormalFromMat4(m) {
    // Inverse-transpose of upper-left 3x3 (column-major)
    const a00 = m[0], a01 = m[1], a02 = m[2];
    const a10 = m[4], a11 = m[5], a12 = m[6];
    const a20 = m[8], a21 = m[9], a22 = m[10];

    const b01 = a22 * a11 - a12 * a21;
    const b11 = -a22 * a10 + a12 * a20;
    const b21 = a21 * a10 - a11 * a20;

    let det = a00 * b01 + a01 * b11 + a02 * b21;
    if (Math.abs(det) < 1e-8) {
      return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    }
    det = 1 / det;

    // Transpose of inverse = cofactor matrix / det
    const out = new Float32Array(9);
    out[0] = b01 * det;
    out[1] = b11 * det;
    out[2] = b21 * det;
    out[3] = (-a22 * a01 + a02 * a21) * det;
    out[4] = (a22 * a00 - a02 * a20) * det;
    out[5] = (-a21 * a00 + a01 * a20) * det;
    out[6] = (a12 * a01 - a02 * a11) * det;
    out[7] = (-a12 * a00 + a02 * a10) * det;
    out[8] = (a11 * a00 - a01 * a10) * det;
    return out;
  }

  function transformVec3(m, x, y, z) {
    const rx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const ry = m[1] * x + m[5] * y + m[9] * z + m[13];
    const rz = m[2] * x + m[6] * y + m[10] * z + m[14];
    const rw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [rx, ry, rz, rw];
  }

  function projectPoint(point3, mvp, width, height) {
    const [x, y, z, w] = transformVec3(mvp, point3[0], point3[1], point3[2]);
    if (Math.abs(w) < 1e-6) return { x: width * 0.5, y: height * 0.5, z: 0, visible: false };
    const ndcX = x / w;
    const ndcY = y / w;
    const ndcZ = z / w;
    return {
      x: (ndcX * 0.5 + 0.5) * width,
      y: (0.5 - ndcY * 0.5) * height,
      z: ndcZ,
      visible: w > 0 && ndcZ >= -1 && ndcZ <= 1,
    };
  }

  // =========================================================================
  // 3. Procedural Low-Poly Geometry Builders
  // =========================================================================

  function createSphereGeometry(radius = 1, latBands = 10, lonBands = 14, sx = 1, sy = 1, sz = 1) {
    const positions = [];
    const normals = [];
    const indices = [];

    for (let lat = 0; lat <= latBands; lat++) {
      const theta = (lat * Math.PI) / latBands;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      for (let lon = 0; lon <= lonBands; lon++) {
        const phi = (lon * 2 * Math.PI) / lonBands;
        const nx = Math.cos(phi) * sinT;
        const ny = cosT;
        const nz = Math.sin(phi) * sinT;
        positions.push(nx * radius * sx, ny * radius * sy, nz * radius * sz);
        const len = Math.hypot(nx / sx, ny / sy, nz / sz) || 1;
        normals.push((nx / sx) / len, (ny / sy) / len, (nz / sz) / len);
      }
    }

    const stride = lonBands + 1;
    for (let lat = 0; lat < latBands; lat++) {
      for (let lon = 0; lon < lonBands; lon++) {
        const first = lat * stride + lon;
        const second = first + stride;
        indices.push(first, first + 1, second);
        indices.push(second, first + 1, second + 1);
      }
    }

    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function createConeGeometry(radius = 0.5, height = 1, segments = 8) {
    const positions = [];
    const normals = [];
    const indices = [];
    const slope = radius / Math.max(height, 0.001);

    // Side faces (faceted low-poly charm)
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const am = (a0 + a1) * 0.5;
      const nx = Math.cos(am);
      const nz = Math.sin(am);
      const nLen = Math.hypot(nx, slope, nz) || 1;
      const fnx = nx / nLen;
      const fny = slope / nLen;
      const fnz = nz / nLen;

      const baseIdx = positions.length / 3;
      // Tip
      positions.push(0, height * 0.65, 0);
      normals.push(fnx, fny, fnz);
      // Base 1
      positions.push(Math.cos(a1) * radius, -height * 0.35, Math.sin(a1) * radius);
      normals.push(fnx, fny, fnz);
      // Base 0
      positions.push(Math.cos(a0) * radius, -height * 0.35, Math.sin(a0) * radius);
      normals.push(fnx, fny, fnz);

      indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
    }

    // Bottom cap
    const centerIdx = positions.length / 3;
    positions.push(0, -height * 0.35, 0);
    normals.push(0, -1, 0);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      positions.push(Math.cos(a) * radius, -height * 0.35, Math.sin(a) * radius);
      normals.push(0, -1, 0);
    }
    for (let i = 0; i < segments; i++) {
      indices.push(centerIdx, centerIdx + 1 + i, centerIdx + 2 + i);
    }

    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function createTorusGeometry(majorR = 0.6, minorR = 0.055, majorSegs = 22, minorSegs = 8) {
    const positions = [];
    const normals = [];
    const indices = [];

    for (let i = 0; i <= majorSegs; i++) {
      const u = (i / majorSegs) * Math.PI * 2;
      const cosU = Math.cos(u);
      const sinU = Math.sin(u);
      for (let j = 0; j <= minorSegs; j++) {
        const v = (j / minorSegs) * Math.PI * 2;
        const cosV = Math.cos(v);
        const sinV = Math.sin(v);
        const r = majorR + minorR * cosV;
        positions.push(r * cosU, minorR * sinV, r * sinU);
        normals.push(cosV * cosU, sinV, cosV * sinU);
      }
    }

    const stride = minorSegs + 1;
    for (let i = 0; i < majorSegs; i++) {
      for (let j = 0; j < minorSegs; j++) {
        const a = i * stride + j;
        const b = a + stride;
        indices.push(a, b, a + 1);
        indices.push(b, b + 1, a + 1);
      }
    }

    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function createOctahedronGeometry(radius = 0.2) {
    const pts = [
      [0, radius, 0],
      [radius, 0, 0],
      [0, 0, radius],
      [-radius, 0, 0],
      [0, 0, -radius],
      [0, -radius, 0],
    ];
    const faces = [
      [0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4],
      [5, 1, 2], [5, 2, 3], [5, 3, 4], [5, 4, 1],
    ];
    const positions = [];
    const normals = [];
    const indices = [];

    for (let f = 0; f < faces.length; f++) {
      const [i0, i1, i2] = faces[f];
      const p0 = pts[i0], p1 = pts[i1], p2 = pts[i2];
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const base = positions.length / 3;
      positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      indices.push(base, base + 1, base + 2);
    }

    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function createBoxGeometry(w = 1, h = 1, d = 1) {
    const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
    const faces = [
      { n: [0, 0, 1], v: [[-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd]] },
      { n: [0, 0, -1], v: [[hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd]] },
      { n: [0, 1, 0], v: [[-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd]] },
      { n: [0, -1, 0], v: [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]] },
      { n: [1, 0, 0], v: [[hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd]] },
      { n: [-1, 0, 0], v: [[-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd]] },
    ];
    const positions = [];
    const normals = [];
    const indices = [];
    for (const face of faces) {
      const base = positions.length / 3;
      for (const p of face.v) {
        positions.push(p[0], p[1], p[2]);
        normals.push(face.n[0], face.n[1], face.n[2]);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function createDiscGeometry(radius = 0.8, segments = 20) {
    const positions = [0, 0, 0];
    const normals = [0, 1, 0];
    const indices = [];
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      positions.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      normals.push(0, 1, 0);
    }
    for (let i = 0; i < segments; i++) {
      indices.push(0, 1 + i + 1, 1 + i);
    }
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function createPyramidGeometry(w = 1, h = 1, d = 1) {
    const hw = w * 0.5, hd = d * 0.5;
    const y0 = -h * 0.35, y1 = h * 0.65;
    const fl = [-hw, y0, hd];
    const fr = [hw, y0, hd];
    const br = [hw, y0, -hd];
    const bl = [-hw, y0, -hd];
    const tip = [0, y1, 0];
    const sideTris = [
      [fl, fr, tip],
      [fr, br, tip],
      [br, bl, tip],
      [bl, fl, tip],
    ];
    const positions = [];
    const normals = [];
    const indices = [];
    for (const [p0, p1, p2] of sideTris) {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const base = positions.length / 3;
      positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      indices.push(base, base + 1, base + 2);
    }
    const baseIdx = positions.length / 3;
    for (const p of [fl, bl, br, fr]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(0, -1, 0);
    }
    indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3);
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint16Array(indices),
    };
  }

  function buildPetMeshes() {
    return {
      head: createSphereGeometry(0.68, 10, 14, 1.12, 0.96, 1.0),
      snout: createSphereGeometry(0.24, 7, 10, 1.18, 0.74, 1.08),
      cheek: createSphereGeometry(0.23, 6, 8, 1.22, 0.76, 0.72),
      nose: createSphereGeometry(0.075, 6, 8, 1.25, 0.85, 0.85),
      earOuter: createConeGeometry(0.28, 0.76, 6),
      earInner: createConeGeometry(0.16, 0.54, 5),
      earTip: createConeGeometry(0.11, 0.25, 6),
      eye: createSphereGeometry(0.115, 7, 10, 0.88, 1.12, 0.65),
      catchlight: createSphereGeometry(0.036, 5, 6, 1, 1, 1),
      blush: createSphereGeometry(0.085, 5, 7, 1.4, 0.62, 0.45),
      body: createSphereGeometry(0.56, 10, 12, 0.94, 1.06, 0.88),
      collar: createTorusGeometry(0.42, 0.095, 18, 8),
      gem: createOctahedronGeometry(0.14),
      paw: createSphereGeometry(0.175, 7, 10, 0.92, 1.16, 0.92),
      foot: createSphereGeometry(0.18, 7, 10, 1.15, 0.68, 1.28),
      tailBase: createSphereGeometry(0.26, 7, 10, 0.9, 0.95, 1.35),
      tailMid: createSphereGeometry(0.30, 8, 10, 0.92, 1.0, 1.38),
      tailTip: createConeGeometry(0.22, 0.56, 7),
      halo: createTorusGeometry(0.54, 0.042, 24, 8),
      ring: createTorusGeometry(0.92, 0.035, 28, 8),
      orb: createSphereGeometry(0.10, 7, 10, 1, 1, 1),
      sparkle: createOctahedronGeometry(0.11),
      holoDeck: createBoxGeometry(1.06, 0.045, 0.48),
      holoKey: createBoxGeometry(0.16, 0.035, 0.11),
      voxelBox: createBoxGeometry(1, 1, 1),
      voxelPyramid: createPyramidGeometry(1, 1, 1),
      shadow: createDiscGeometry(0.76, 20),
    };
  }

  // =========================================================================
  // 4. Articulated Pose & Draw-List Evaluation (Pure Function)
  // =========================================================================

  function evaluatePetScene(stateName, tSec, { lookX = 0, lookY = 0, blink = 1, dragTiltX = 0, skin = DEFAULT_SKIN } = {}) {
    const state = normalizePetState(stateName);
    const activeSkin = normalizePetSkin(skin);
    const meta = STATE_META[state];
    const items = [];

    // Base procedural animation curves per state
    let rootY = Math.sin(tSec * 2.1) * 0.065;
    let rootX = 0;
    let rootYaw = Math.sin(tSec * 0.8) * 0.12 + lookX * 0.28 + dragTiltX * 0.16;
    let rootPitch = lookY * 0.14;
    let rootRoll = Math.sin(tSec * 1.1) * 0.025 - dragTiltX * 0.10;
    let headPitch = Math.sin(tSec * 1.8) * 0.04 + lookY * 0.24;
    let headYaw = Math.sin(tSec * 0.65) * 0.14 + lookX * 0.34;
    let headRoll = Math.sin(tSec * 1.2) * 0.03;

    let earLTilt = 0.26 + Math.sin(tSec * 1.7) * 0.04;
    let earRTilt = -0.26 - Math.sin(tSec * 1.7 + 0.8) * 0.04;
    let earPitch = 0.08;
    let pawL = { pos: [-0.46, -0.44, 0.34], rot: [0.35, 0.15, 0.22] };
    let pawR = { pos: [0.46, -0.44, 0.34], rot: [0.35, -0.15, -0.22] };
    let tailSwing = Math.sin(tSec * 2.4) * 0.34;
    let haloY = 1.24 + Math.sin(tSec * 2.6) * 0.05;
    let haloTilt = Math.sin(tSec * 1.4) * 0.14;
    let haloScale = 1.0;
    let showBlush = false;

    if (state === 'idle') {
      // Periodic subtle ear twitch
      const twitchPhase = tSec % 4.5;
      if (twitchPhase < 0.24) {
        earRTilt -= Math.sin((twitchPhase / 0.24) * Math.PI) * 0.24;
      }
    } else if (state === 'working') {
      rootY = Math.sin(tSec * 5.2) * 0.045;
      headPitch = 0.18 + Math.sin(tSec * 7.6) * 0.065;
      headYaw = Math.sin(tSec * 3.1) * 0.14;
      earPitch = 0.26;
      const tapL = Math.sin(tSec * 14.0) * 0.09;
      const tapR = Math.sin(tSec * 14.0 + Math.PI) * 0.09;
      pawL = { pos: [-0.34, -0.42 + tapL, 0.56], rot: [-0.45 + tapL * 2, 0.12, 0.08] };
      pawR = { pos: [0.34, -0.42 + tapR, 0.56], rot: [-0.45 + tapR * 2, -0.12, -0.08] };
      tailSwing = Math.sin(tSec * 4.4) * 0.25;
      haloTilt = 0.22;
    } else if (state === 'thinking') {
      rootY = Math.sin(tSec * 1.9) * 0.05;
      headRoll = 0.25 + Math.sin(tSec * 1.2) * 0.05;
      headPitch = -0.08 + Math.sin(tSec * 1.6) * 0.04;
      headYaw = -0.16 + Math.sin(tSec * 0.9) * 0.12;
      earLTilt = 0.42;
      earRTilt = -0.18;
      pawR = { pos: [0.24, -0.14, 0.58], rot: [-0.92, -0.35, -0.42] };
      pawL = { pos: [-0.44, -0.48, 0.30], rot: [0.3, 0.1, 0.2] };
      tailSwing = Math.sin(tSec * 1.5) * 0.22;
      haloY = 1.32 + Math.sin(tSec * 2.0) * 0.04;
    } else if (state === 'waiting') {
      const bounce = Math.abs(Math.sin(tSec * 5.2));
      rootY = bounce * 0.22 - 0.04;
      headPitch = -0.06 + bounce * 0.08;
      earLTilt = 0.22 - bounce * 0.08;
      earRTilt = -0.22 + bounce * 0.08;
      const wave = Math.sin(tSec * 11.5) * 0.42;
      pawR = { pos: [0.58, 0.14 + bounce * 0.08, 0.36], rot: [-0.4, -0.15, -1.25 + wave] };
      pawL = { pos: [-0.46, -0.40 + bounce * 0.06, 0.36], rot: [0.25, 0.15, 0.28] };
      tailSwing = Math.sin(tSec * 6.8) * 0.48;
      haloScale = 1.08 + Math.sin(tSec * 6.0) * 0.12;
      showBlush = true;
    } else if (state === 'alert') {
      rootX = Math.sin(tSec * 28.0) * 0.085;
      rootY = Math.abs(Math.sin(tSec * 11.0)) * 0.08;
      headPitch = -0.10;
      earLTilt = 0.62;
      earRTilt = -0.62;
      earPitch = -0.35;
      pawL = { pos: [-0.54, -0.12, 0.46], rot: [-0.72, 0.25, 0.42] };
      pawR = { pos: [0.54, -0.12, 0.46], rot: [-0.72, -0.25, -0.42] };
      tailSwing = Math.sin(tSec * 14.0) * 0.18;
      haloScale = 1.15 + Math.sin(tSec * 12.0) * 0.10;
    } else if (state === 'happy') {
      const hop = Math.abs(Math.sin(tSec * 6.2));
      rootY = hop * 0.34 - 0.04;
      rootYaw = Math.sin(tSec * 3.1) * 0.42;
      headRoll = Math.sin(tSec * 6.2) * 0.14;
      earLTilt = 0.16 + hop * 0.12;
      earRTilt = -0.16 - hop * 0.12;
      pawL = { pos: [-0.56, 0.12 + hop * 0.14, 0.32], rot: [-0.3, 0.2, 1.18] };
      pawR = { pos: [0.56, 0.12 + hop * 0.14, 0.32], rot: [-0.3, -0.2, -1.18] };
      tailSwing = Math.sin(tSec * 9.5) * 0.56;
      haloY = 1.32 + hop * 0.14;
      haloScale = 1.12 + hop * 0.12;
      showBlush = true;
    }

    // Palette (warm ceramic white fox + slate-jade accents + coral inner ears)
    const furMain = [0.97, 0.95, 0.91];
    const furWarm = [0.94, 0.89, 0.82];
    const earCoral = [0.95, 0.54, 0.52];
    const earTipDark = [0.16, 0.24, 0.28];
    const collarCol = [0.15, 0.22, 0.26];
    const noseCol = [0.14, 0.13, 0.15];

    const rootM = mat4Compose({
      pos: [rootX, rootY - 0.12, 0],
      rot: [rootPitch, rootYaw, rootRoll],
    });

    // Ground soft contact shadow (independent of jump height, shrinks when jumping)
    const shadowScale = Math.max(0.55, 1.0 - Math.max(0, rootY) * 0.9);
    items.push({
      mesh: 'shadow',
      matrix: mat4Compose({ pos: [rootX, -1.16, 0], scale: [shadowScale, 1, shadowScale * 0.85] }),
      color: [0.06, 0.09, 0.12],
      emissive: [0, 0, 0],
      alpha: 0.22 * shadowScale,
      rim: [0, 0, 0],
    });

    if (activeSkin === 'dog') {
      // =====================================================================
      // Cozy Chibi Voxel Shiba Inu Puppy (warm honey-apricot coat + cream face mask)
      // Stepped-voxel soft silhouette, chibi 1.4:1 head-to-body, warm matte plush lighting
      // =====================================================================
      const shibaGold = [0.92, 0.62, 0.32];
      const shibaGoldDeep = [0.85, 0.52, 0.25];
      const shibaCream = [0.99, 0.95, 0.88];
      const shibaEarInner = [0.97, 0.76, 0.68];
      const shibaPaw = [0.98, 0.92, 0.82];
      const shibaEye = [0.16, 0.11, 0.10];
      const shibaNose = [0.20, 0.14, 0.13];
      const shibaBlush = [0.96, 0.58, 0.62];
      const shibaTongue = [0.95, 0.48, 0.54];
      const shibaBandana = [0.86, 0.33, 0.34];
      const shibaBell = [0.97, 0.80, 0.34];
      const matteRim = [0.12, 0.08, 0.05];
      const softAccent = [
        meta.accent[0] * 0.68 + 0.22,
        meta.accent[1] * 0.68 + 0.22,
        meta.accent[2] * 0.68 + 0.22,
      ];

      const pushBox = (parent, spec, color, { emissive = [0, 0, 0], alpha = 1, rim = matteRim, gloss = 0.0 } = {}) => {
        items.push({
          mesh: 'voxelBox',
          matrix: mat4Multiply(parent, mat4Compose(spec)),
          color,
          emissive,
          alpha,
          rim,
          spec: gloss,
        });
      };

      // Chibi chubby torso (smaller than head for cute 1.4:1 plush ratio)
      pushBox(rootM, { pos: [0, -0.44, -0.02], scale: [0.78, 0.58, 0.68] }, shibaGold);
      // Soft stepped side/back fur rounds out the silhouette
      pushBox(rootM, { pos: [0, -0.44, -0.02], scale: [0.84, 0.46, 0.56] }, shibaGold);
      // Cream chest/belly patch
      pushBox(rootM, { pos: [0, -0.46, 0.29], scale: [0.52, 0.44, 0.12] }, shibaCream);

      // Cozy red bandana scarf snugly joining head and body (zero floating neck gap)
      pushBox(rootM, { pos: [0, -0.14, 0.02], scale: [0.76, 0.16, 0.68] }, shibaBandana);
      pushBox(rootM, { pos: [0, -0.24, 0.35], rot: [0, 0, Math.PI * 0.25], scale: [0.22, 0.22, 0.08] }, shibaBandana);
      // Little warm golden bell / state charm on bandana
      pushBox(
        rootM,
        { pos: [0, -0.22, 0.41], rot: [0, tSec * 1.1, 0], scale: [0.13, 0.13, 0.11] },
        state === 'idle' ? shibaBell : softAccent,
        { emissive: [0.14, 0.11, 0.04], gloss: 0.25 }
      );

      // Seated chubby cream voxel feet
      pushBox(rootM, { pos: [-0.23, -0.78, 0.22], rot: [0, 0.16, 0], scale: [0.24, 0.17, 0.32] }, shibaPaw);
      pushBox(rootM, { pos: [0.23, -0.78, 0.22], rot: [0, -0.16, 0], scale: [0.24, 0.17, 0.32] }, shibaPaw);

      // Chubby paws positioned cleanly outside torso & below head (never clipping cheeks!)
      const dogPawL = state === 'happy'
        ? { pos: [-0.52, -0.22 + Math.abs(Math.sin(tSec * 6.2)) * 0.10, 0.22], rot: [-0.35, 0.15, 0.85] }
        : state === 'waiting'
          ? { pos: [-0.46, -0.40, 0.24], rot: [0.20, 0.10, 0.18] }
          : state === 'working'
            ? { pos: [-0.28, -0.44 + Math.sin(tSec * 14.0) * 0.07, 0.48], rot: [-0.45, 0.10, 0.08] }
            : state === 'alert'
              ? { pos: [-0.52, -0.26, 0.32], rot: [-0.55, 0.20, 0.45] }
              : { pos: [-0.46, -0.44, 0.22], rot: [0.28, 0.12, 0.16] };
      const dogPawR = state === 'happy'
        ? { pos: [0.52, -0.22 + Math.abs(Math.sin(tSec * 6.2)) * 0.10, 0.22], rot: [-0.35, -0.15, -0.85] }
        : state === 'waiting'
          ? { pos: [0.54, -0.18, 0.28], rot: [-0.35, -0.10, -0.92 + Math.sin(tSec * 11.5) * 0.32] }
          : state === 'working'
            ? { pos: [0.28, -0.44 + Math.sin(tSec * 14.0 + Math.PI) * 0.07, 0.48], rot: [-0.45, -0.10, -0.08] }
            : state === 'thinking'
              ? { pos: [0.24, -0.22, 0.46], rot: [-0.85, -0.25, -0.35] }
              : state === 'alert'
                ? { pos: [0.52, -0.26, 0.32], rot: [-0.55, -0.20, -0.45] }
                : { pos: [0.46, -0.44, 0.22], rot: [0.28, -0.12, -0.16] };

      pushBox(rootM, { pos: dogPawL.pos, rot: dogPawL.rot, scale: [0.21, 0.30, 0.21] }, shibaPaw);
      pushBox(rootM, { pos: dogPawR.pos, rot: dogPawR.rot, scale: [0.21, 0.30, 0.21] }, shibaPaw);

      // Curled fluffy Shiba tail wagging behind torso
      const tailBaseM = mat4Multiply(rootM, mat4Compose({ pos: [0, -0.42, -0.40], rot: [0.45, tailSwing * 0.78, 0] }));
      pushBox(tailBaseM, { pos: [0, 0.10, -0.14], scale: [0.34, 0.34, 0.44] }, shibaGold);
      const tailTipM = mat4Multiply(tailBaseM, mat4Compose({ pos: [0, 0.28, -0.26], rot: [0.55, tailSwing * 0.45, 0] }));
      pushBox(tailTipM, { pos: [0, 0, 0], scale: [0.25, 0.25, 0.25] }, shibaCream);

      // Articulated Chibi Stepped-Voxel Shiba Head (tucked snugly onto bandana collar)
      const headM = mat4Multiply(rootM, mat4Compose({
        pos: [0, 0.29, 0.04],
        rot: [headPitch, headYaw, headRoll],
      }));
      // Main golden Shiba head core + stepped top/side bevels for plush softness
      pushBox(headM, { pos: [0, 0.03, 0], scale: [1.04, 0.80, 0.88] }, shibaGold);
      pushBox(headM, { pos: [0, 0.44, -0.01], scale: [0.88, 0.10, 0.74] }, shibaGold);
      pushBox(headM, { pos: [0, -0.02, 0.01], scale: [1.14, 0.62, 0.74] }, shibaGold);

      // Classic Shiba cream face mask: plump cream lower cheeks + chin + cute nose bridge
      pushBox(headM, { pos: [0, -0.18, 0.22], scale: [1.07, 0.40, 0.50] }, shibaCream);
      pushBox(headM, { pos: [-0.47, -0.15, 0.16], scale: [0.26, 0.34, 0.48] }, shibaCream);
      pushBox(headM, { pos: [0.47, -0.15, 0.16], scale: [0.26, 0.34, 0.48] }, shibaCream);
      // Center cream muzzle bridge reaching softly between eyes
      pushBox(headM, { pos: [0, -0.09, 0.42], scale: [0.44, 0.28, 0.12] }, shibaCream);
      // Cute protruding rounded-stepped snout + warm espresso button nose
      pushBox(headM, { pos: [0, -0.18, 0.50], scale: [0.44, 0.24, 0.24] }, shibaCream);
      pushBox(headM, { pos: [0, -0.12, 0.63], scale: [0.16, 0.10, 0.08] }, shibaNose, { gloss: 0.22 });
      // Subtle cute little cocoa mouth line under nose
      pushBox(headM, { pos: [0, -0.22, 0.625], scale: [0.14, 0.035, 0.03] }, shibaNose);

      // Tiny happy/waiting pink tongue peeking below smile
      if (state === 'happy' || state === 'waiting') {
        const tongueBob = Math.sin(tSec * 12.0) * 0.015;
        pushBox(headM, { pos: [0, -0.275 + tongueBob, 0.60], scale: [0.12, 0.095, 0.05] }, shibaTongue);
      }

      // Expressive chibi eyes + crisp white catchlight (ONLY when open!) + Shiba cream brow dots ("豆眉")
      const isSquintHappy = state === 'happy';
      const eyeScaleY = isSquintHappy ? 0.26 : Math.max(0.14, blink);
      for (const side of [-1, 1]) {
        // Iconic cream Shiba "豆眉" eyebrow dots popping clearly against the golden forehead
        pushBox(
          headM,
          { pos: [side * 0.24, 0.23, 0.445], scale: [0.13, 0.085, 0.04] },
          shibaCream
        );
        // Cute espresso eyes
        pushBox(
          headM,
          { pos: [side * 0.26, 0.03, 0.455], scale: [0.17, 0.20 * eyeScaleY, 0.06] },
          shibaEye,
          { gloss: isSquintHappy ? 0.08 : 0.24 }
        );
        // Inner sparkle catchlight only when eye is open (never floats above squinting eyes!)
        if (eyeScaleY > 0.60) {
          pushBox(
            headM,
            { pos: [side * 0.26 - 0.035, 0.075, 0.49], scale: [0.058, 0.058, 0.02] },
            [1.0, 0.99, 0.96],
            { emissive: [0.22, 0.21, 0.20] }
          );
          pushBox(
            headM,
            { pos: [side * 0.26 + 0.04, -0.01, 0.49], scale: [0.032, 0.032, 0.02] },
            [1.0, 0.99, 0.96],
            { emissive: [0.16, 0.16, 0.15] }
          );
        }
        // Soft warm rosy cheek blushes tucked nicely on the cream cheek puffs
        const blushBoost = showBlush ? 1.15 : 1.0;
        pushBox(
          headM,
          { pos: [side * 0.40, -0.14, 0.472], scale: [0.16 * blushBoost, 0.08 * blushBoost, 0.035] },
          shibaBlush,
          { alpha: 0.85 }
        );
      }

      // Perky Shiba triangular voxel ears (warm gold outer, soft coral-cream inner)
      const dogEars = [
        { side: -1, tilt: 0.18 + (earLTilt - 0.26) * 0.7 },
        { side: 1, tilt: -0.18 + (earRTilt + 0.26) * 0.7 },
      ];
      for (const ear of dogEars) {
        const earM = mat4Multiply(headM, mat4Compose({
          pos: [ear.side * 0.35, 0.56, 0.02],
          rot: [earPitch, ear.side * 0.10, ear.tilt],
        }));
        items.push({
          mesh: 'voxelPyramid',
          matrix: mat4Multiply(earM, mat4Compose({ scale: [0.40, 0.48, 0.38] })),
          color: shibaGoldDeep,
          emissive: [0, 0, 0],
          alpha: 1,
          rim: matteRim,
          spec: 0.0,
        });
        items.push({
          mesh: 'voxelPyramid',
          matrix: mat4Multiply(earM, mat4Compose({ pos: [0, -0.04, 0.09], scale: [0.22, 0.28, 0.16] })),
          color: shibaEarInner,
          emissive: [0, 0, 0],
          alpha: 1,
          rim: matteRim,
          spec: 0.0,
        });
      }

      // Tiny soft pastel floating status charm orbiting gently above ear height
      const orbitA = tSec * (state === 'thinking' ? 2.8 : 1.5);
      pushBox(
        rootM,
        {
          pos: [Math.cos(orbitA) * 0.82, 1.02 + Math.sin(tSec * 2.5) * 0.05, Math.sin(orbitA) * 0.38],
          rot: [tSec * 1.1, tSec * 1.6, 0],
          scale: [0.12, 0.12, 0.12],
        },
        softAccent,
        {
          emissive: [softAccent[0] * 0.14, softAccent[1] * 0.14, softAccent[2] * 0.14],
          alpha: 0.88,
          gloss: 0.14,
        }
      );
    } else {
      // =====================================================================
      // Luminous Spirit Fox Skin
      // =====================================================================
      // Torso & collar & spirit gem
      const bodyM = mat4Multiply(rootM, mat4Compose({ pos: [0, -0.46, 0] }));
      items.push({ mesh: 'body', matrix: bodyM, color: furMain, emissive: [0.03, 0.03, 0.03], alpha: 1, rim: meta.rim });
      items.push({
        mesh: 'collar',
        matrix: mat4Multiply(rootM, mat4Compose({ pos: [0, -0.02, 0.02], rot: [0.14, 0, 0] })),
        color: collarCol,
        emissive: [0.02, 0.04, 0.05],
        alpha: 1,
        rim: meta.accent,
      });
      items.push({
        mesh: 'gem',
        matrix: mat4Multiply(rootM, mat4Compose({ pos: [0, -0.14, 0.52], rot: [0, tSec * 1.4, 0] })),
        color: meta.accent,
        emissive: [meta.accent[0] * 0.65, meta.accent[1] * 0.65, meta.accent[2] * 0.65],
        alpha: 0.96,
        rim: [1, 1, 1],
      });

      // Seated little feet
      items.push({
        mesh: 'foot',
        matrix: mat4Multiply(rootM, mat4Compose({ pos: [-0.26, -0.94, 0.22], rot: [0, 0.18, 0] })),
        color: furWarm,
        emissive: [0.02, 0.02, 0.02],
        alpha: 1,
        rim: meta.rim,
      });
      items.push({
        mesh: 'foot',
        matrix: mat4Multiply(rootM, mat4Compose({ pos: [0.26, -0.94, 0.22], rot: [0, -0.18, 0] })),
        color: furWarm,
        emissive: [0.02, 0.02, 0.02],
        alpha: 1,
        rim: meta.rim,
      });

      // Articulated Paws
      items.push({
        mesh: 'paw',
        matrix: mat4Multiply(rootM, mat4Compose(pawL)),
        color: furWarm,
        emissive: [0.02, 0.02, 0.02],
        alpha: 1,
        rim: meta.rim,
      });
      items.push({
        mesh: 'paw',
        matrix: mat4Multiply(rootM, mat4Compose(pawR)),
        color: furWarm,
        emissive: [0.02, 0.02, 0.02],
        alpha: 1,
        rim: meta.rim,
      });

      // Articulated 3-segment Fluffy Spirit Tail
      const tailBaseM = mat4Multiply(rootM, mat4Compose({ pos: [0, -0.68, -0.52], rot: [0.35, tailSwing * 0.55, 0] }));
      items.push({ mesh: 'tailBase', matrix: tailBaseM, color: furMain, emissive: [0.03, 0.03, 0.03], alpha: 1, rim: meta.rim });
      const tailMidM = mat4Multiply(tailBaseM, mat4Compose({ pos: [0, 0.18, -0.36], rot: [0.46, tailSwing * 0.72, 0] }));
      items.push({ mesh: 'tailMid', matrix: tailMidM, color: furMain, emissive: [0.04, 0.04, 0.04], alpha: 1, rim: meta.rim });
      const tailTipM = mat4Multiply(tailMidM, mat4Compose({ pos: [0, 0.34, -0.26], rot: [-0.42, tailSwing * 0.5, 0] }));
      items.push({
        mesh: 'tailTip',
        matrix: tailTipM,
        color: meta.accent,
        emissive: [meta.accent[0] * 0.45, meta.accent[1] * 0.45, meta.accent[2] * 0.45],
        alpha: 1,
        rim: [1, 1, 1],
      });

      // Articulated Head Assembly
      const headM = mat4Multiply(rootM, mat4Compose({
        pos: [0, 0.46, 0.06],
        rot: [headPitch, headYaw, headRoll],
      }));

      items.push({ mesh: 'head', matrix: headM, color: furMain, emissive: [0.04, 0.04, 0.04], alpha: 1, rim: meta.rim });
      items.push({
        mesh: 'snout',
        matrix: mat4Multiply(headM, mat4Compose({ pos: [0, -0.13, 0.58] })),
        color: [1.0, 0.98, 0.95],
        emissive: [0.04, 0.04, 0.04],
        alpha: 1,
        rim: meta.rim,
      });
      items.push({
        mesh: 'nose',
        matrix: mat4Multiply(headM, mat4Compose({ pos: [0, -0.07, 0.80] })),
        color: noseCol,
        emissive: [0.02, 0.02, 0.02],
        alpha: 1,
        rim: [0.6, 0.6, 0.6],
      });

      // Soft Fox Cheek Tufts
      items.push({
        mesh: 'cheek',
        matrix: mat4Multiply(headM, mat4Compose({ pos: [-0.62, -0.14, 0.14], rot: [0, 0.25, -0.28] })),
        color: furMain,
        emissive: [0.03, 0.03, 0.03],
        alpha: 1,
        rim: meta.rim,
      });
      items.push({
        mesh: 'cheek',
        matrix: mat4Multiply(headM, mat4Compose({ pos: [0.62, -0.14, 0.14], rot: [0, -0.25, 0.28] })),
        color: furMain,
        emissive: [0.03, 0.03, 0.03],
        alpha: 1,
        rim: meta.rim,
      });

      // Expressive Blinking Eyes + Catchlights
      const eyeScaleY = state === 'happy' ? 0.52 : Math.max(0.12, blink);
      const eyeEmissive = [meta.eye[0] * 0.58, meta.eye[1] * 0.58, meta.eye[2] * 0.58];
      for (const side of [-1, 1]) {
        const eyeM = mat4Multiply(headM, mat4Compose({
          pos: [side * 0.27, 0.05, 0.59],
          rot: [0, side * 0.18, 0],
          scale: [1, eyeScaleY, 1],
        }));
        items.push({ mesh: 'eye', matrix: eyeM, color: meta.eye, emissive: eyeEmissive, alpha: 1, rim: [1, 1, 1] });
        if (eyeScaleY > 0.35) {
          items.push({
            mesh: 'catchlight',
            matrix: mat4Multiply(headM, mat4Compose({ pos: [side * 0.24 + 0.035, 0.10, 0.67] })),
            color: [1, 1, 1],
            emissive: [0.95, 0.98, 1],
            alpha: 1,
            rim: [1, 1, 1],
          });
        }
        if (showBlush) {
          items.push({
            mesh: 'blush',
            matrix: mat4Multiply(headM, mat4Compose({ pos: [side * 0.39, -0.12, 0.55], rot: [0, side * 0.35, 0] })),
            color: [0.98, 0.48, 0.54],
            emissive: [0.42, 0.14, 0.18],
            alpha: 0.78,
            rim: [1, 0.7, 0.7],
          });
        }
      }

      // Left & Right Articulated Fox Ears
      const ears = [
        { side: -1, tilt: earLTilt },
        { side: 1, tilt: earRTilt },
      ];
      for (const ear of ears) {
        const earBaseM = mat4Multiply(headM, mat4Compose({
          pos: [ear.side * 0.44, 0.62, -0.02],
          rot: [earPitch, ear.side * 0.12, ear.tilt],
        }));
        items.push({ mesh: 'earOuter', matrix: earBaseM, color: furMain, emissive: [0.03, 0.03, 0.03], alpha: 1, rim: meta.rim });
        items.push({
          mesh: 'earInner',
          matrix: mat4Multiply(earBaseM, mat4Compose({ pos: [0, -0.04, 0.12] })),
          color: earCoral,
          emissive: [0.16, 0.05, 0.05],
          alpha: 1,
          rim: [1, 0.8, 0.75],
        });
        items.push({
          mesh: 'earTip',
          matrix: mat4Multiply(earBaseM, mat4Compose({ pos: [0, 0.44, 0] })),
          color: earTipDark,
          emissive: [meta.accent[0] * 0.18, meta.accent[1] * 0.18, meta.accent[2] * 0.18],
          alpha: 1,
          rim: meta.accent,
        });
      }

      // Floating Crown Halo
      const haloM = mat4Multiply(rootM, mat4Compose({
        pos: [0, haloY, -0.04],
        rot: [haloTilt, tSec * 0.9, Math.sin(tSec * 1.1) * 0.08],
        scale: [haloScale, haloScale, haloScale],
      }));
      items.push({
        mesh: 'halo',
        matrix: haloM,
        color: meta.halo,
        emissive: [meta.halo[0] * 0.68, meta.halo[1] * 0.68, meta.halo[2] * 0.68],
        alpha: 0.92,
        rim: [1, 1, 1],
      });
    }

    // State-Specific Live 3D Props (gentle pastel illumination, no blinding neon)
    if (state === 'working') {
      // Soft floating mini keyboard + gentle rising sparkles
      const deckM = mat4Multiply(rootM, mat4Compose({
        pos: [0, -0.62, 0.78],
        rot: [0.28, 0, 0],
      }));
      items.push({
        mesh: 'holoDeck',
        matrix: deckM,
        color: [0.42, 0.74, 0.88],
        emissive: [0.08, 0.18, 0.24],
        alpha: 0.56,
        rim: [0.35, 0.62, 0.75],
        spec: 0.06,
      });
      for (let i = 0; i < 4; i++) {
        const kx = -0.33 + i * 0.22;
        const glow = 0.5 + 0.5 * Math.sin(tSec * 11 + i * 1.7);
        items.push({
          mesh: 'holoKey',
          matrix: mat4Multiply(deckM, mat4Compose({ pos: [kx, 0.045 + glow * 0.02, 0.02] })),
          color: [0.76, 0.90, 0.96],
          emissive: [0.10 * glow, 0.22 * glow, 0.28 * glow],
          alpha: 0.86,
          rim: [0.4, 0.65, 0.75],
          spec: 0.08,
        });
      }
      for (let i = 0; i < 4; i++) {
        const pPhase = (tSec * 0.9 + i * 0.25) % 1;
        const angle = tSec * 2.1 + i * 1.57;
        items.push({
          mesh: 'sparkle',
          matrix: mat4Multiply(rootM, mat4Compose({
            pos: [Math.cos(angle) * 0.72, -0.3 + pPhase * 1.25, Math.sin(angle) * 0.52 + 0.25],
            rot: [tSec * 2, tSec * 3, 0],
            scale: [0.52 * (1 - pPhase * 0.5), 0.52 * (1 - pPhase * 0.5), 0.52 * (1 - pPhase * 0.5)],
          })),
          color: [0.55, 0.82, 0.94],
          emissive: [0.14, 0.24, 0.30],
          alpha: (1 - pPhase) * 0.78,
          rim: [0.4, 0.6, 0.7],
          spec: 0.12,
        });
      }
    } else if (state === 'thinking') {
      // Orbiting luminous thought dots
      for (let i = 0; i < 3; i++) {
        const a = tSec * 2.4 + (i * Math.PI * 2) / 3;
        const sc = 0.78 + i * 0.22;
        items.push({
          mesh: 'orb',
          matrix: mat4Multiply(rootM, mat4Compose({
            pos: [Math.cos(a) * 0.74, 1.18 + Math.sin(tSec * 3 + i) * 0.12 + i * 0.07, Math.sin(a) * 0.44],
            scale: [sc, sc, sc],
          })),
          color: meta.accent,
          emissive: [meta.accent[0] * 0.72, meta.accent[1] * 0.72, meta.accent[2] * 0.72],
          alpha: 0.92,
          rim: [1, 1, 1],
        });
      }
    } else if (state === 'waiting') {
      // Pulsing golden attention ring
      const pulse = (tSec * 1.2) % 1;
      const rScale = 0.86 + pulse * 0.52;
      items.push({
        mesh: 'ring',
        matrix: mat4Multiply(rootM, mat4Compose({
          pos: [0, 0.2, 0],
          rot: [Math.PI * 0.42, 0, Math.sin(tSec * 3) * 0.1],
          scale: [rScale, rScale, rScale],
        })),
        color: meta.halo,
        emissive: [meta.halo[0] * 0.8, meta.halo[1] * 0.8, meta.halo[2] * 0.8],
        alpha: (1 - pulse) * 0.82,
        rim: [1, 1, 1],
      });
    } else if (state === 'alert') {
      // Warning amber/red ring + alert exclamation crystal
      const pulse = 0.95 + Math.sin(tSec * 14) * 0.14;
      items.push({
        mesh: 'ring',
        matrix: mat4Multiply(rootM, mat4Compose({
          pos: [0, 0.16, 0],
          rot: [Math.PI * 0.36, 0, 0],
          scale: [pulse, pulse, pulse],
        })),
        color: [0.98, 0.32, 0.28],
        emissive: [0.95, 0.28, 0.20],
        alpha: 0.88,
        rim: [1, 0.85, 0.5],
      });
      items.push({
        mesh: 'sparkle',
        matrix: mat4Multiply(rootM, mat4Compose({
          pos: [0, 1.54 + Math.sin(tSec * 14) * 0.08, 0.12],
          rot: [0, tSec * 4.5, 0],
          scale: [1.1, 1.8, 1.1],
        })),
        color: [1.0, 0.52, 0.22],
        emissive: [1.0, 0.42, 0.18],
        alpha: 0.98,
        rim: [1, 1, 1],
      });
    } else if (state === 'happy') {
      // Soft pastel celebratory sparkle burst
      for (let i = 0; i < 7; i++) {
        const a = tSec * 2.6 + (i * Math.PI * 2) / 7;
        const burst = (tSec * 1.2 + i * 0.19) % 1;
        const r = 0.72 + burst * 0.48;
        const y = 0.25 + Math.sin(burst * Math.PI) * 1.10;
        const sc = Math.sin(burst * Math.PI) * 0.82;
        const col = i % 3 === 0 ? [0.98, 0.85, 0.46] : (i % 3 === 1 ? [0.56, 0.88, 0.76] : [0.98, 0.72, 0.78]);
        items.push({
          mesh: 'sparkle',
          matrix: mat4Multiply(rootM, mat4Compose({
            pos: [Math.cos(a) * r, y, Math.sin(a) * r * 0.55],
            rot: [tSec * 3 + i, tSec * 4, i],
            scale: [sc, sc, sc],
          })),
          color: col,
          emissive: [col[0] * 0.24, col[1] * 0.24, col[2] * 0.24],
          alpha: Math.min(0.88, sc * 0.95),
          rim: [0.6, 0.6, 0.6],
          spec: 0.08,
        });
      }
    }

    return items;
  }

  // =========================================================================
  // 5. Hit-Testing Geometry (Click-Through Support for Tauri Shell)
  // =========================================================================

  function pointInRect(x, y, rect) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function hitTestPet(clientX, clientY, {
    petBounds = null,
    bubbleRect = null,
    menuRect = null,
    previewRect = null,
    dragging = false,
  } = {}) {
    if (dragging) return true;
    if (pointInRect(clientX, clientY, menuRect)) return true;
    if (pointInRect(clientX, clientY, bubbleRect)) return true;
    if (pointInRect(clientX, clientY, previewRect)) return true;
    if (!petBounds || petBounds.rx <= 0 || petBounds.ry <= 0) return false;
    const dx = (clientX - petBounds.cx) / petBounds.rx;
    const dy = (clientY - petBounds.cy) / petBounds.ry;
    return (dx * dx + dy * dy) <= 1.0;
  }

  function computePetScreenBounds(width, height, { offsetX = 0, offsetY = 0, radiusScale = 1 } = {}) {
    const minDim = Math.min(width || 280, height || 280);
    const rx = Math.max(46, minDim * 0.30 * radiusScale);
    const ry = Math.max(58, minDim * 0.38 * radiusScale);
    return {
      cx: (width || 280) * 0.5 + offsetX,
      cy: (height || 280) * 0.54 + offsetY,
      rx,
      ry,
    };
  }

  // =========================================================================
  // 6. WebGL 1.0 Renderer & 2D Canvas 3D Fallback Renderer
  // =========================================================================

  const VERT_SRC = [
    'attribute vec3 aPosition;',
    'attribute vec3 aNormal;',
    'uniform mat4 uModel;',
    'uniform mat4 uViewProj;',
    'uniform mat3 uNormalMatrix;',
    'varying vec3 vNormal;',
    'varying vec3 vWorldPos;',
    'void main() {',
    '  vec4 world = uModel * vec4(aPosition, 1.0);',
    '  vWorldPos = world.xyz;',
    '  vNormal = normalize(uNormalMatrix * aNormal);',
    '  gl_Position = uViewProj * world;',
    '}',
  ].join('\n');

  const FRAG_SRC = [
    'precision mediump float;',
    'varying vec3 vNormal;',
    'varying vec3 vWorldPos;',
    'uniform vec3 uColor;',
    'uniform vec3 uEmissive;',
    'uniform vec3 uRimColor;',
    'uniform float uAlpha;',
    'uniform float uSpec;',
    'uniform vec3 uCameraPos;',
    'void main() {',
    '  vec3 N = normalize(vNormal);',
    '  vec3 V = normalize(uCameraPos - vWorldPos);',
    '  vec3 keyDir = normalize(vec3(0.45, 0.80, 0.78));',
    '  vec3 fillDir = normalize(vec3(-0.65, 0.25, 0.55));',
    '  float keyWrap = pow(dot(N, keyDir) * 0.5 + 0.5, 1.45);',
    '  float fillWrap = max(dot(N, fillDir) * 0.5 + 0.5, 0.0);',
    '  float hemi = 0.5 + 0.5 * N.y;',
    '  vec3 shadowTint = mix(vec3(0.76, 0.68, 0.66), vec3(0.90, 0.86, 0.82), hemi);',
    '  vec3 lightCol = shadowTint * 0.58 + vec3(0.42, 0.39, 0.36) * keyWrap + vec3(0.12, 0.12, 0.13) * fillWrap;',
    '  vec3 H = normalize(keyDir + V);',
    '  float spec = pow(max(dot(N, H), 0.0), 32.0) * uSpec;',
    '  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.16;',
    '  vec3 lit = uColor * lightCol + vec3(spec) + uRimColor * fresnel + uEmissive;',
    '  lit = lit / (vec3(1.0) + max(lit - vec3(0.86), vec3(0.0)) * 0.75);',
    '  gl_FragColor = vec4(clamp(lit, 0.0, 0.97) * uAlpha, uAlpha);',
    '}',
  ].join('\n');

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createWebGLRenderer(canvas, meshes) {
    let gl = null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: true,
        premultipliedAlpha: true,
        depth: true,
        powerPreference: 'low-power',
      });
    } catch {
      return null;
    }
    if (!gl) return null;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    const loc = {
      aPosition: gl.getAttribLocation(program, 'aPosition'),
      aNormal: gl.getAttribLocation(program, 'aNormal'),
      uModel: gl.getUniformLocation(program, 'uModel'),
      uViewProj: gl.getUniformLocation(program, 'uViewProj'),
      uNormalMatrix: gl.getUniformLocation(program, 'uNormalMatrix'),
      uColor: gl.getUniformLocation(program, 'uColor'),
      uEmissive: gl.getUniformLocation(program, 'uEmissive'),
      uRimColor: gl.getUniformLocation(program, 'uRimColor'),
      uAlpha: gl.getUniformLocation(program, 'uAlpha'),
      uSpec: gl.getUniformLocation(program, 'uSpec'),
      uCameraPos: gl.getUniformLocation(program, 'uCameraPos'),
    };

    const gpuMeshes = {};
    for (const [name, geo] of Object.entries(meshes)) {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, geo.positions, gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, geo.normals, gl.STATIC_DRAW);

      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);

      gpuMeshes[name] = { posBuf, normBuf, idxBuf, count: geo.indices.length };
    }

    return {
      backend: 'webgl',
      render(items, { width, height, dpr, cameraPos, viewProj }) {
        const pw = Math.max(1, Math.round(width * dpr));
        const ph = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
        gl.viewport(0, 0, pw, ph);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(program);
        gl.uniformMatrix4fv(loc.uViewProj, false, viewProj);
        gl.uniform3f(loc.uCameraPos, cameraPos[0], cameraPos[1], cameraPos[2]);

        // Draw opaque meshes first, then translucent props
        const opaque = [];
        const translucent = [];
        for (const item of items) {
          if (item.alpha < 0.99) translucent.push(item);
          else opaque.push(item);
        }

        const drawBatch = (batch, depthWrite) => {
          gl.depthMask(depthWrite);
          for (const item of batch) {
            const gm = gpuMeshes[item.mesh];
            if (!gm) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, gm.posBuf);
            gl.enableVertexAttribArray(loc.aPosition);
            gl.vertexAttribPointer(loc.aPosition, 3, gl.FLOAT, false, 0, 0);

            gl.bindBuffer(gl.ARRAY_BUFFER, gm.normBuf);
            gl.enableVertexAttribArray(loc.aNormal);
            gl.vertexAttribPointer(loc.aNormal, 3, gl.FLOAT, false, 0, 0);

            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gm.idxBuf);

            gl.uniformMatrix4fv(loc.uModel, false, item.matrix);
            gl.uniformMatrix3fv(loc.uNormalMatrix, false, mat3NormalFromMat4(item.matrix));
            gl.uniform3f(loc.uColor, item.color[0], item.color[1], item.color[2]);
            gl.uniform3f(loc.uEmissive, item.emissive[0], item.emissive[1], item.emissive[2]);
            gl.uniform3f(loc.uRimColor, item.rim[0], item.rim[1], item.rim[2]);
            gl.uniform1f(loc.uAlpha, item.alpha);
            gl.uniform1f(loc.uSpec, typeof item.spec === 'number' ? item.spec : 0.04);
            gl.drawElements(gl.TRIANGLES, gm.count, gl.UNSIGNED_SHORT, 0);
          }
        };

        drawBatch(opaque, true);
        drawBatch(translucent, false);
        gl.depthMask(true);
      },
    };
  }

  function createCanvas2DFallbackRenderer(canvas, meshes) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    return {
      backend: 'canvas2d-3d',
      render(items, { width, height, dpr, viewProj }) {
        const pw = Math.max(1, Math.round(width * dpr));
        const ph = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const tris = [];
        const lx = 0.45, ly = 0.70, lz = 0.56;

        for (const item of items) {
          const geo = meshes[item.mesh];
          if (!geo) continue;
          const mvp = mat4Multiply(viewProj, item.matrix);
          const nMat = mat3NormalFromMat4(item.matrix);
          const pos = geo.positions;
          const norm = geo.normals;
          const idx = geo.indices;

          for (let i = 0; i < idx.length; i += 3) {
            const i0 = idx[i] * 3;
            const i1 = idx[i + 1] * 3;
            const i2 = idx[i + 2] * 3;

            const p0 = projectPoint([pos[i0], pos[i0 + 1], pos[i0 + 2]], mvp, width, height);
            const p1 = projectPoint([pos[i1], pos[i1 + 1], pos[i1 + 2]], mvp, width, height);
            const p2 = projectPoint([pos[i2], pos[i2 + 1], pos[i2 + 2]], mvp, width, height);
            if (!p0.visible && !p1.visible && !p2.visible) continue;

            // Screen-space winding cull for solid meshes
            const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
            if (cross > 0 && item.alpha >= 0.99) continue;

            const nx = (norm[i0] + norm[i1] + norm[i2]) / 3;
            const ny = (norm[i0 + 1] + norm[i1 + 1] + norm[i2 + 1]) / 3;
            const nz = (norm[i0 + 2] + norm[i1 + 2] + norm[i2 + 2]) / 3;
            const wnx = nMat[0] * nx + nMat[3] * ny + nMat[6] * nz;
            const wny = nMat[1] * nx + nMat[4] * ny + nMat[7] * nz;
            const wnz = nMat[2] * nx + nMat[5] * ny + nMat[8] * nz;
            const nLen = Math.hypot(wnx, wny, wnz) || 1;
            const diff = Math.max(0, (wnx * lx + wny * ly + wnz * lz) / nLen);
            const rim = Math.pow(1 - Math.max(0, wnz / nLen), 2.8) * 0.14;
            const shade = 0.56 + diff * 0.36;

            const r = Math.min(246, Math.round((item.color[0] * shade + item.rim[0] * rim + item.emissive[0]) * 255));
            const g = Math.min(244, Math.round((item.color[1] * shade + item.rim[1] * rim + item.emissive[1]) * 255));
            const b = Math.min(240, Math.round((item.color[2] * shade + item.rim[2] * rim + item.emissive[2]) * 255));

            tris.push({
              z: (p0.z + p1.z + p2.z) / 3,
              p0, p1, p2,
              fill: `rgba(${r},${g},${b},${item.alpha.toFixed(3)})`,
            });
          }
        }

        tris.sort((a, b) => b.z - a.z);
        for (const tri of tris) {
          ctx.beginPath();
          ctx.moveTo(tri.p0.x, tri.p0.y);
          ctx.lineTo(tri.p1.x, tri.p1.y);
          ctx.lineTo(tri.p2.x, tri.p2.y);
          ctx.closePath();
          ctx.fillStyle = tri.fill;
          ctx.fill();
        }
      },
    };
  }

  // Expose pure core for unit testing
  const pet3dCore = Object.freeze({
    VALID_STATES,
    VALID_SKINS,
    DEFAULT_SKIN,
    STATE_META,
    normalizePetState,
    normalizePetSkin,
    resolveNotifyEmote,
    computeFrameBudget,
    shouldRenderLoopRun,
    createPetStateMachine,
    mat4Identity,
    mat4Multiply,
    mat4Perspective,
    mat4Compose,
    mat3NormalFromMat4,
    projectPoint,
    buildPetMeshes,
    evaluatePetScene,
    hitTestPet,
    computePetScreenBounds,
  });

  if (typeof globalThis !== 'undefined') {
    globalThis.__pet3dCore = pet3dCore;
  }

  // =========================================================================
  // 7. Browser / Tauri Runtime Controller
  // =========================================================================

  function bootPetOverlay() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const canvas = document.getElementById('pet-canvas');
    if (!canvas) return;

    const params = new URLSearchParams(window.location.search || '');
    const token = params.get('token') || window.__PET_BRIDGE_TOKEN__ || '';
    const isPreview = params.get('preview') === '1' || params.get('preview') === 'true';

    if (isPreview) {
      document.body.classList.add('preview-mode');
    }

    const savedTheme = (() => {
      try { return window.localStorage?.getItem('agy-pet-theme') || ''; } catch { return ''; }
    })();
    if (savedTheme === 'light' || savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }

    const speechEl = document.getElementById('pet-speech-bubble');
    const speechNameEl = document.getElementById('pet-speech-name');
    const speechMoodEl = document.getElementById('pet-speech-mood');
    const speechTextEl = document.getElementById('pet-speech-text');
    const menuEl = document.getElementById('pet-context-menu');
    const previewBarEl = document.getElementById('pet-preview-bar');
    const notifyLabelEl = document.getElementById('ctx-toggle-notify-label');
    const skinLabelEl = document.getElementById('ctx-toggle-skin-label');
    const toastEl = document.getElementById('pet-toast');

    const meshes = buildPetMeshes();
    const renderer = createWebGLRenderer(canvas, meshes) || createCanvas2DFallbackRenderer(canvas, meshes);
    const stateMachine = createPetStateMachine('idle');

    const savedSkin = (() => {
      const fromParam = params.get('skin');
      if (fromParam) return normalizePetSkin(fromParam);
      try {
        const stored = window.localStorage?.getItem('agy-pet-skin');
        if (stored) return normalizePetSkin(stored);
      } catch {}
      return DEFAULT_SKIN;
    })();

    let petName = '旺财';
    let petSkin = savedSkin;
    let petVisible = true;
    let notifyPaused = false;
    let workspaceDir = '';
    let documentHidden = Boolean(document.hidden || document.visibilityState === 'hidden');
    let disposed = false;

    let rafId = 0;
    let lastRenderTs = 0;
    let startTs = performance.now();
    let lookX = 0;
    let lookY = 0;
    let targetLookX = 0;
    let targetLookY = 0;
    let dragOffsetX = 0;
    let dragOffsetY = 0;
    let dragVelocityX = 0;
    let nextBlinkAt = performance.now() + 2600;
    let blinkEndAt = 0;

    let bubbleTimer = 0;
    let toastTimer = 0;
    let menuOpen = false;
    let dragging = false;
    let pointerDown = false;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let dragStartOffX = 0;
    let dragStartOffY = 0;
    let lastPassthrough = null;
    let currentBounds = computePetScreenBounds(window.innerWidth, window.innerHeight);

    function authHeaders(extra = {}) {
      const headers = { ...extra };
      if (token) headers.Authorization = `Bearer ${token}`;
      return headers;
    }

    async function apiFetch(path, options = {}) {
      const headers = authHeaders(options.headers || {});
      if (options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      return fetch(path, { ...options, headers });
    }

    function invokeTauri(cmd, payload) {
      try {
        if (window.__TAURI__?.core?.invoke) {
          return window.__TAURI__.core.invoke(cmd, payload);
        }
        if (window.__TAURI_INTERNALS__?.invoke) {
          return window.__TAURI_INTERNALS__.invoke(cmd, payload);
        }
      } catch {
        // Plain browser no-op
      }
      return null;
    }

    function hasTauriHost() {
      return Boolean(window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke);
    }

    function postPassthrough(passthrough) {
      const next = Boolean(passthrough);
      if (lastPassthrough === next) return;
      lastPassthrough = next;
      const p = invokeTauri('set_pet_passthrough', { passthrough: next });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }

    function showToast(message) {
      if (!toastEl || !message) return;
      toastEl.textContent = String(message);
      toastEl.classList.add('is-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toastEl.classList.remove('is-visible');
      }, 2400);
    }

    function showBubble(text, durationMs = 5200) {
      if (!speechEl || !speechTextEl) return;
      const clean = String(text || '').trim();
      clearTimeout(bubbleTimer);
      if (!clean) {
        speechEl.classList.remove('is-visible');
        return;
      }
      const meta = stateMachine.getMeta();
      if (speechNameEl) speechNameEl.textContent = petName;
      if (speechMoodEl) speechMoodEl.textContent = meta.label;
      speechTextEl.textContent = clean;
      speechEl.classList.add('is-visible');
      if (durationMs > 0) {
        bubbleTimer = setTimeout(() => {
          speechEl.classList.remove('is-visible');
        }, durationMs);
      }
    }

    function updateNotifyMenuLabel() {
      if (notifyLabelEl) {
        notifyLabelEl.textContent = notifyPaused ? '恢复通知' : '暂停通知';
      }
    }

    function updateSkinMenuLabel() {
      if (skinLabelEl) {
        skinLabelEl.textContent = petSkin === 'dog' ? '切换外观：灵狐' : '切换外观：像素小狗';
      }
    }

    function setPetSkin(nextSkin, { persist = true, notifyUser = false } = {}) {
      petSkin = normalizePetSkin(nextSkin);
      updateSkinMenuLabel();
      if (persist) {
        try { window.localStorage?.setItem('agy-pet-skin', petSkin); } catch {}
      }
      if (notifyUser) {
        showToast(petSkin === 'dog' ? '已切换为像素小狗' : '已切换为白色灵狐');
      }
    }

    function closeContextMenu() {
      if (!menuEl) return;
      menuOpen = false;
      menuEl.classList.remove('is-open');
    }

    function openContextMenu(clientX, clientY) {
      if (!menuEl) return;
      menuOpen = true;
      updateNotifyMenuLabel();
      updateSkinMenuLabel();
      menuEl.classList.add('is-open');
      const rect = menuEl.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - rect.width - 8);
      const maxY = Math.max(8, window.innerHeight - rect.height - 8);
      menuEl.style.left = `${Math.min(maxX, Math.max(8, clientX))}px`;
      menuEl.style.top = `${Math.min(maxY, Math.max(8, clientY))}px`;
      postPassthrough(false);
    }

    async function openChatDialog() {
      let handled = false;
      try {
        const res = await apiFetch('/api/shell/command', {
          method: 'POST',
          body: JSON.stringify({ action: 'open_chat' }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (hasTauriHost() || data.handled === true || data.shellConnected === true) {
            handled = true;
          }
        }
      } catch {
        // Fallback below
      }
      if (!handled && !hasTauriHost()) {
        const chatUrl = token ? `/chat?token=${encodeURIComponent(token)}` : '/chat';
        window.open(chatUrl, 'agy-pet-chat', 'width=440,height=660');
      }
    }

    function getElementVisibleRect(el, className) {
      if (!el || (className && !el.classList.contains(className))) return null;
      return el.getBoundingClientRect();
    }

    function performHitTest(clientX, clientY) {
      return hitTestPet(clientX, clientY, {
        petBounds: currentBounds,
        bubbleRect: getElementVisibleRect(speechEl, 'is-visible'),
        menuRect: menuOpen ? menuEl?.getBoundingClientRect() : null,
        previewRect: isPreview ? previewBarEl?.getBoundingClientRect() : null,
        dragging,
      });
    }

    window.__petHitTest = (clientX, clientY) => performHitTest(Number(clientX), Number(clientY));

    function stopRenderLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function syncRenderLoop() {
      const canRun = shouldRenderLoopRun({ documentHidden, petVisible, disposed });
      if (!canRun) {
        stopRenderLoop();
        return;
      }
      if (!rafId && renderer) {
        lastRenderTs = 0;
        rafId = requestAnimationFrame(tick);
      }
    }

    function tick(now) {
      if (!shouldRenderLoopRun({ documentHidden, petVisible, disposed })) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(tick);

      const state = stateMachine.getState(now);
      const budget = computeFrameBudget(state);
      if (lastRenderTs > 0 && (now - lastRenderTs) < budget.intervalMs - 1.5) {
        return;
      }
      lastRenderTs = now;

      // Smooth gaze & drag inertia
      lookX += (targetLookX - lookX) * 0.14;
      lookY += (targetLookY - lookY) * 0.14;
      dragVelocityX *= 0.82;

      // Natural blinking cycle
      let blink = 1;
      if (now >= nextBlinkAt) {
        blinkEndAt = now + 150;
        nextBlinkAt = now + 2800 + Math.random() * 2600;
      }
      if (now < blinkEndAt) {
        const phase = 1 - (blinkEndAt - now) / 150;
        blink = Math.abs(Math.cos(phase * Math.PI));
      }

      const width = Math.max(120, window.innerWidth || 280);
      const height = Math.max(120, window.innerHeight || 280);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Map browser drag offset cleanly into camera world shift
      const shiftX = (dragOffsetX / width) * 3.8;
      const shiftY = -(dragOffsetY / height) * 3.8;
      const cameraPos = [0, 0.25, 4.9];
      const proj = mat4Perspective((38 * Math.PI) / 180, width / height, 0.2, 30);
      const view = mat4Compose({ pos: [shiftX, -0.18 + shiftY, -4.9], rot: [0.06, 0, 0] });
      const viewProj = mat4Multiply(proj, view);

      const tSec = (now - startTs) / 1000;
      const sceneItems = evaluatePetScene(state, tSec, {
        lookX,
        lookY,
        blink,
        dragTiltX: dragVelocityX,
        skin: petSkin,
      });

      renderer.render(sceneItems, { width, height, dpr, cameraPos, viewProj });
      currentBounds = computePetScreenBounds(width, height, { offsetX: dragOffsetX, offsetY: dragOffsetY });

      if (speechEl && speechEl.classList.contains('is-visible')) {
        speechEl.style.left = `${Math.min(width - 90, Math.max(90, currentBounds.cx))}px`;
        speechEl.style.top = `${Math.max(10, currentBounds.cy - currentBounds.ry - 56)}px`;
      }
    }

    function applyPetPayload(pet) {
      if (!pet || typeof pet !== 'object') return;
      if (typeof pet.name === 'string' && pet.name.trim()) {
        petName = pet.name.trim();
      }
      if (typeof pet.workspaceDir === 'string') {
        workspaceDir = pet.workspaceDir;
      }
      if (typeof pet.visible === 'boolean') {
        petVisible = pet.visible;
        syncRenderLoop();
      }
      if (pet.settings && typeof pet.settings === 'object') {
        notifyPaused = pet.settings.petNotifyMode === 'off' || pet.settings.petNotifyMode === 'mute';
        updateNotifyMenuLabel();
      }
      const nextMood = pet.anim || pet.mood;
      if (nextMood) {
        stateMachine.setState(nextMood, { durationMs: Number(pet.durationMs) || 0 });
      }
      if (typeof pet.bubble === 'string' && pet.bubble.trim()) {
        showBubble(pet.bubble, Number(pet.bubbleDurationMs) || 5600);
      }
    }

    function handleSseEvent(eventType, rawData) {
      let data = rawData;
      if (typeof rawData === 'string') {
        try { data = JSON.parse(rawData); } catch { return; }
      }
      if (!data || typeof data !== 'object') return;
      const type = eventType === 'message' && data.type ? data.type : eventType;

      if (type === 'state') {
        applyPetPayload(data.pet || data);
      } else if (type === 'emote') {
        const mood = data.anim || data.mood || data.state;
        if (mood) {
          stateMachine.setState(mood, { durationMs: Number(data.durationMs) || 0 });
        }
        if (data.bubble) {
          showBubble(data.bubble, Number(data.durationMs) || 5600);
        }
      } else if (type === 'notify') {
        const emote = resolveNotifyEmote(data);
        stateMachine.setState(emote, { durationMs: 4200 });
        if (data.title && !notifyPaused) {
          showBubble(data.title, 4400);
        }
      } else if (type === 'command') {
        if (data.action === 'hide_pet') {
          petVisible = false;
          syncRenderLoop();
        } else if (data.action === 'show_pet') {
          petVisible = true;
          syncRenderLoop();
        } else if (data.action === 'pause_notify') {
          notifyPaused = true;
          updateNotifyMenuLabel();
        } else if (data.action === 'resume_notify') {
          notifyPaused = false;
          updateNotifyMenuLabel();
        } else if (data.action === 'toggle_notify_mute') {
          notifyPaused = typeof data.muted === 'boolean' ? data.muted : !notifyPaused;
          updateNotifyMenuLabel();
        } else if (data.action === 'set_skin' && data.skin) {
          setPetSkin(data.skin, { persist: true, notifyUser: true });
        } else if (data.action === 'toggle_skin') {
          setPetSkin(petSkin === 'dog' ? 'fox' : 'dog', { persist: true, notifyUser: true });
        }
      }
    }

    // SSE connection with clean backoff reconnect
    let es = null;
    let reconnectTimer = 0;
    let reconnectDelay = 1200;

    function connectEvents() {
      if (disposed || typeof EventSource === 'undefined') return;
      if (es) {
        try { es.close(); } catch {}
        es = null;
      }
      const url = `/api/events?token=${encodeURIComponent(token)}`;
      try {
        es = new EventSource(url);
      } catch {
        return;
      }

      const bindType = (name) => {
        es.addEventListener(name, (ev) => handleSseEvent(name, ev.data));
      };
      bindType('state');
      bindType('emote');
      bindType('notify');
      bindType('command');
      es.onmessage = (ev) => handleSseEvent('message', ev.data);
      es.onopen = () => { reconnectDelay = 1200; };
      es.onerror = () => {
        if (es) {
          try { es.close(); } catch {}
          es = null;
        }
        if (!disposed) {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(connectEvents, reconnectDelay);
          reconnectDelay = Math.min(12000, Math.round(reconnectDelay * 1.6));
        }
      };
    }

    async function loadInitialState() {
      try {
        const res = await apiFetch('/api/state');
        if (res.ok) {
          const data = await res.json();
          applyPetPayload(data.pet || data);
        }
      } catch {
        // Offline / preview mode operates gracefully
      }
    }

    // Pointer interaction, drag, click, hit-test & passthrough updates
    window.addEventListener('pointermove', (ev) => {
      const hit = performHitTest(ev.clientX, ev.clientY);
      canvas.classList.toggle('is-hit', hit);
      postPassthrough(!hit);

      // Gentle gaze towards cursor
      const nx = ((ev.clientX - currentBounds.cx) / Math.max(120, window.innerWidth * 0.5));
      const ny = ((ev.clientY - currentBounds.cy) / Math.max(120, window.innerHeight * 0.5));
      targetLookX = Math.max(-1, Math.min(1, nx));
      targetLookY = Math.max(-1, Math.min(1, ny));

      if (pointerDown && !hasTauriHost()) {
        const dx = ev.clientX - pointerStartX;
        const dy = ev.clientY - pointerStartY;
        if (!dragging && Math.hypot(dx, dy) > 5) {
          dragging = true;
          canvas.classList.add('is-dragging');
        }
        if (dragging) {
          const prevX = dragOffsetX;
          const limitX = Math.max(40, window.innerWidth * 0.36);
          const limitY = Math.max(40, window.innerHeight * 0.36);
          dragOffsetX = Math.max(-limitX, Math.min(limitX, dragStartOffX + dx));
          dragOffsetY = Math.max(-limitY, Math.min(limitY, dragStartOffY + dy));
          dragVelocityX = Math.max(-1.5, Math.min(1.5, (dragOffsetX - prevX) * 0.12));
        }
      }
    });

    canvas.addEventListener('pointerdown', (ev) => {
      if (menuOpen) closeContextMenu();
      if (ev.button !== 0) return;
      if (!performHitTest(ev.clientX, ev.clientY)) return;

      pointerDown = true;
      dragging = false;
      pointerStartX = ev.clientX;
      pointerStartY = ev.clientY;
      dragStartOffX = dragOffsetX;
      dragStartOffY = dragOffsetY;

      if (hasTauriHost()) {
        // Start native window drag on drag intent; keep quick click responsive
        const onMoveForTauriDrag = (moveEv) => {
          if (Math.hypot(moveEv.clientX - pointerStartX, moveEv.clientY - pointerStartY) > 6) {
            dragging = true;
            window.removeEventListener('pointermove', onMoveForTauriDrag);
            try {
              const win = window.__TAURI__?.window?.getCurrentWindow?.();
              if (win?.startDragging) {
                win.startDragging().catch(() => {});
              } else {
                const p = invokeTauri('plugin:window|start_dragging');
                if (p && typeof p.catch === 'function') p.catch(() => {});
              }
            } catch {}
          }
        };
        const cleanupTauriDrag = () => {
          window.removeEventListener('pointermove', onMoveForTauriDrag);
          window.removeEventListener('pointerup', cleanupTauriDrag);
        };
        window.addEventListener('pointermove', onMoveForTauriDrag);
        window.addEventListener('pointerup', cleanupTauriDrag);
      }
    });

    window.addEventListener('pointerup', (ev) => {
      if (!pointerDown) return;
      const wasDragging = dragging;
      pointerDown = false;
      dragging = false;
      canvas.classList.remove('is-dragging');

      if (!wasDragging && ev.button === 0 && performHitTest(ev.clientX, ev.clientY)) {
        stateMachine.setState('happy', { durationMs: 1400 });
        showBubble('来啦来啦，对话框马上开~', 2400);
        void openChatDialog();
      }
    });

    window.addEventListener('pointerleave', () => {
      targetLookX = 0;
      targetLookY = 0;
      if (!menuOpen && !dragging) {
        postPassthrough(true);
      }
    });

    speechEl?.addEventListener('click', () => {
      void openChatDialog();
    });

    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (!performHitTest(ev.clientX, ev.clientY) && !isPreview) return;
      openContextMenu(ev.clientX, ev.clientY);
    });

    document.addEventListener('click', (ev) => {
      if (menuOpen && menuEl && !menuEl.contains(ev.target)) {
        closeContextMenu();
      }
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && menuOpen) {
        closeContextMenu();
      }
    });

    // Context Menu Actions
    menuEl?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      closeContextMenu();

      if (action === 'open_chat') {
        await openChatDialog();
      } else if (action === 'hide_pet') {
        petVisible = false;
        syncRenderLoop();
        await Promise.allSettled([
          apiFetch('/api/pet/visibility', { method: 'POST', body: JSON.stringify({ visible: false }) }),
          apiFetch('/api/shell/command', { method: 'POST', body: JSON.stringify({ action: 'hide_pet' }) }),
        ]);
        showToast('已隐藏 3D 宠物（GPU 渲染已暂停）');
      } else if (action === 'toggle_skin') {
        setPetSkin(petSkin === 'dog' ? 'fox' : 'dog', { persist: true, notifyUser: true });
        stateMachine.setState('happy', { durationMs: 1200 });
      } else if (action === 'toggle_notify') {
        notifyPaused = !notifyPaused;
        updateNotifyMenuLabel();
        const cmd = notifyPaused ? 'pause_notify' : 'resume_notify';
        await apiFetch('/api/shell/command', {
          method: 'POST',
          body: JSON.stringify({ action: cmd, paused: notifyPaused }),
        }).catch(() => {});
        showToast(notifyPaused ? '已暂停桌面通知' : '已恢复桌面通知');
      } else if (action === 'open_workspace') {
        await apiFetch('/api/shell/command', {
          method: 'POST',
          body: JSON.stringify({ action: 'open_workspace', workspaceDir }),
        }).catch(() => {});
        showToast(workspaceDir ? `目录: ${workspaceDir}` : '已请求打开宠物项目目录');
      }
    });

    // Preview toolbar handlers (only active when ?preview=1)
    previewBarEl?.addEventListener('click', (ev) => {
      const stateBtn = ev.target.closest('[data-preview-state]');
      if (stateBtn) {
        const next = stateBtn.getAttribute('data-preview-state');
        stateMachine.setState(next);
        showBubble(`状态切换为: ${STATE_META[normalizePetState(next)].label}`, 3000);
        return;
      }
      if (ev.target.closest('#preview-bubble-btn')) {
        showBubble(`汪！我是${petName}，点我就能聊天，窗口我都帮你盯着呢~`, 4800);
      } else if (ev.target.closest('#preview-theme-btn')) {
        const cur = document.documentElement.getAttribute('data-theme');
        const next = cur === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { window.localStorage?.setItem('agy-pet-theme', next); } catch {}
      }
    });

    // 0-GPU visibility lifecycle
    document.addEventListener('visibilitychange', () => {
      documentHidden = Boolean(document.hidden || document.visibilityState === 'hidden');
      syncRenderLoop();
    });

    window.addEventListener('pagehide', () => {
      disposed = true;
      stopRenderLoop();
      clearTimeout(reconnectTimer);
      if (es) {
        try { es.close(); } catch {}
        es = null;
      }
    });

    window.__petRendererStatus = () => ({
      running: rafId !== 0,
      paused: rafId === 0,
      documentHidden,
      petVisible,
      skin: petSkin,
      state: stateMachine.getState(),
      targetFps: computeFrameBudget(stateMachine.getState()).fps,
      backend: renderer?.backend || 'none',
    });

    updateSkinMenuLabel();
    syncRenderLoop();
    void loadInitialState();
    connectEvents();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootPetOverlay, { once: true });
    } else {
      bootPetOverlay();
    }
  }
})();
