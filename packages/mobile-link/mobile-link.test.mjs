import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { deflateRawSync, gzipSync, inflateRawSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const PKG_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(PKG_DIR, '..', '..');

// ---------------------------------------------------------------------------
// 独立推算的 BaoCode Link v2 协议黄金测试向量（MIT 独立实现，严禁复制 GPL 代码）
// ---------------------------------------------------------------------------
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function deriveEd25519Pub32(seed32) {
  const priv = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seed32)]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = createPublicKey(priv).export({ format: 'der', type: 'spki' });
  return Uint8Array.from(spki.subarray(spki.length - 32));
}

function refSafetyCode(desktopPub32, phonePub32) {
  const digest = createHash('sha256')
    .update(Buffer.from('baocode-safety-v2', 'utf8'))
    .update(Buffer.from(desktopPub32))
    .update(Buffer.from(phonePub32))
    .digest();
  const groups = [];
  for (let i = 0; i < 4; i++) {
    const num = ((digest[i * 3] << 16) | (digest[i * 3 + 1] << 8) | digest[i * 3 + 2]) % 1000;
    groups.push(String(num).padStart(3, '0'));
  }
  return groups;
}

function refFingerprint(pub32) {
  const hex = createHash('sha256')
    .update(Buffer.from(pub32))
    .digest()
    .subarray(0, 16)
    .toString('hex')
    .toUpperCase();
  return hex.match(/.{4}/g).join(' ');
}

function refLinkDigest(value) {
  const text = JSON.stringify(value);
  let a = 0x811c9dc5 >>> 0;
  let b = 5381 >>> 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    a = Math.imul((a ^ unit) >>> 0, 0x01000193) >>> 0;
    b = (Math.imul(b, 33) ^ unit) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

export const GOLDEN = Object.freeze({
  desktopSeed: Uint8Array.from({ length: 32 }, () => 0x11),
  phoneSeed: Uint8Array.from({ length: 32 }, () => 0x22),
  desktopPubHex: 'd04ab232742bb4ab3a1368bd4615e4e6d0224ab71a016baf8520a332c9778737',
  desktopPubB64Url: '0EqyMnQrtKs6E2i9RhXk5tAiSrcaAWuvhSCjMsl3hzc',
  phonePubHex: 'a09aa5f47a6759802ff955f8dc2d2a14a5c99d23be97f864127ff9383455a4f0',
  desktopFingerprint: '10BA 682C 8AD1 3513 971E 8B56 881A AB8B',
  zeroKey: new Uint8Array(32),
  seqKey: Uint8Array.from({ length: 32 }, (_, i) => i),
  zeroFingerprint: '6668 7AAD F862 BD77 6C8F C18B 8E9F 8E20',
  safetyDesktopPhone: ['115', '453', '501', '176'],
  safetyZeroSeq: ['087', '704', '190', '165'],
  token16: Uint8Array.from({ length: 16 }, () => 0x33),
  token16B64Url: Buffer.alloc(16, 0x33).toString('base64url'),
  digestVectors: [
    { input: {}, expected: '5465b825005971e3' },
    { input: { t: 'user', text: 'hello' }, expected: '11e9f21f24c46895' },
    { input: { t: 'text', text: '你好世界' }, expected: '20fd6c7eb04db25c' },
  ],
  maxMessage: 32 * 1024 * 1024,
  frameHeaderBytes: 5,
  alpn: 'baocode/link/2',
});

// ---------------------------------------------------------------------------
// 独立 QR Code SVG 解析与 ISO/IEC 18004 结构/Byte-Mode 解码校验器
// ---------------------------------------------------------------------------

// ISO/IEC 18004 Alignment Pattern center coordinates (v1..v40)
const ALIGNMENT_CENTERS = [
  [],
  [],
  [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
  [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
  [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106], [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130], [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142], [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
];

// Format info EC level bits (2 bits): 01=L, 00=M, 11=Q, 10=H
const FORMAT_EC_LEVEL = { 0b01: 'L', 0b00: 'M', 0b11: 'Q', 0b10: 'H' };

// ISO/IEC 18004 RS block counts & total codewords (subset v1..v20 for L/M/Q/H)
// Format: [totalCodewords, ecCodewordsPerBlock, numBlocks]
const QR_RS_TABLE = {
  // v: { L: [total, ecPerBlock, blocks], M: ..., Q: ..., H: ... }
  1:  { L: [26, 7, 1],   M: [26, 10, 1],  Q: [26, 13, 1],  H: [26, 17, 1] },
  2:  { L: [44, 10, 1],  M: [44, 16, 1],  Q: [44, 22, 1],  H: [44, 28, 1] },
  3:  { L: [70, 15, 1],  M: [70, 26, 1],  Q: [70, 18, 2],  H: [70, 22, 2] },
  4:  { L: [100, 20, 1], M: [100, 18, 2], Q: [100, 26, 2], H: [100, 16, 4] },
  5:  { L: [134, 26, 1], M: [134, 24, 2], Q: [134, 18, 4], H: [134, 22, 4] },
  6:  { L: [172, 18, 2], M: [172, 16, 4], Q: [172, 24, 4], H: [172, 28, 4] },
  7:  { L: [196, 20, 2], M: [196, 18, 4], Q: [196, 18, 6], H: [196, 26, 5] },
  8:  { L: [242, 24, 2], M: [242, 22, 4], Q: [242, 22, 6], H: [242, 26, 6] },
  9:  { L: [292, 30, 2], M: [292, 22, 5], Q: [292, 20, 8], H: [292, 24, 8] },
  10: { L: [346, 18, 4], M: [346, 26, 5], Q: [346, 24, 8], H: [346, 28, 8] },
  11: { L: [404, 20, 4], M: [404, 30, 5], Q: [404, 28, 8], H: [404, 24, 11] },
  12: { L: [466, 24, 4], M: [466, 22, 8], Q: [466, 26, 10], H: [466, 28, 11] },
  13: { L: [532, 26, 4], M: [532, 22, 9], Q: [532, 24, 12], H: [532, 22, 16] },
  14: { L: [581, 30, 4], M: [581, 24, 9], Q: [581, 20, 16], H: [581, 24, 16] },
  15: { L: [655, 22, 6], M: [655, 24, 10], Q: [655, 30, 12], H: [655, 24, 18] },
  16: { L: [733, 24, 6], M: [733, 28, 10], Q: [733, 24, 17], H: [733, 30, 16] },
  17: { L: [815, 28, 6], M: [815, 28, 11], Q: [815, 28, 16], H: [815, 28, 19] },
  18: { L: [901, 30, 6], M: [901, 26, 13], Q: [901, 28, 18], H: [901, 28, 21] },
  19: { L: [991, 28, 7], M: [991, 26, 14], Q: [991, 26, 21], H: [991, 26, 25] },
  20: { L: [1085, 28, 8], M: [1085, 26, 16], Q: [1085, 30, 20], H: [1085, 28, 25] },
};

function bch15Remainder(bits15) {
  let rem = bits15 & 0x7fff;
  const poly = 0x537; // x^10 + x^8 + x^5 + x^4 + x^2 + x + 1
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return rem;
}

function bch18Remainder(bits18) {
  let rem = bits18 & 0x3ffff;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 12);
  }
  return rem;
}

function maskBit(maskPattern, r, c) {
  switch (maskPattern) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (((r >> 1) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) & 1) === 0;
    case 7: return ((((r + c) % 2) + ((r * c) % 3)) & 1) === 0;
    default: throw new Error(`Invalid QR mask pattern: ${maskPattern}`);
  }
}

/**
 * 从 SVG 文本中提取 QR Code 模块矩阵（自动剥离四周 quiet zone），支持 <rect> 与 <path d="M x y h w v h ...">。
 */
export function extractQrMatrixFromSvg(svg) {
  assert.equal(typeof svg, 'string', 'QR SVG must be a string');
  assert.match(svg, /<svg\b/i, 'QR SVG must contain <svg>');
  const strippedNs = svg.replace(/\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/gi, '');
  assert.doesNotMatch(strippedNs, /https?:\/\/|cdn\.|<image\b|<script\b/i, 'QR SVG must be pure inline SVG with no external refs or scripts');

  const viewBoxMatch = svg.match(/viewBox\s*=\s*["']\s*([-\d.]+)[,\s]+([-\d.]+)[,\s]+([-\d.]+)[,\s]+([-\d.]+)\s*["']/i);
  assert.ok(viewBoxMatch, 'QR SVG must specify viewBox');
  const vbW = Number(viewBoxMatch[3]);
  const vbH = Number(viewBoxMatch[4]);
  assert.ok(vbW > 0 && vbW === vbH, `QR SVG viewBox must be square, got ${vbW}x${vbH}`);

  // 收集所有绘制出的深色模块矩形 (x, y, w, h)
  const rects = [];
  const rectRe = /<rect\b([^>]*?)\/?>/gi;
  let m;
  while ((m = rectRe.exec(svg)) !== null) {
    const attrs = m[1];
    const fillMatch = attrs.match(/\bfill\s*=\s*["']([^"']+)["']/i);
    const fill = fillMatch ? fillMatch[1].trim().toLowerCase() : '';
    // 跳过白色背景 rect
    if (fill === '#fff' || fill === '#ffffff' || fill === 'white' || fill === 'none' || fill === 'transparent') {
      continue;
    }
    const numAttr = (name, fallback = 0) => {
      const hit = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([-\\d.]+)["']`, 'i'));
      return hit ? Number(hit[1]) : fallback;
    };
    const x = numAttr('x', 0);
    const y = numAttr('y', 0);
    const w = numAttr('width', 0);
    const h = numAttr('height', 0);
    if (w > 0 && h > 0 && !(x === 0 && y === 0 && w >= vbW && h >= vbH)) {
      rects.push({ x, y, w, h });
    }
  }

  // 解析 <path d="..."> 中的单元方格（例如 M10 4h1v1h-1z 或 M10,4h3v1h-3z）
  const pathRe = /<path\b([^>]*?)\/?>/gi;
  while ((m = pathRe.exec(svg)) !== null) {
    const attrs = m[1];
    const dMatch = attrs.match(/\bd\s*=\s*["']([^"']+)["']/i);
    if (!dMatch) continue;
    const d = dMatch[1];
    const cellRe = /M\s*([-\d.]+)[\s,]+([-\d.]+)\s*h\s*([-\d.]+)\s*v\s*([-\d.]+)\s*h\s*[-\d.]+\s*[zZ]/g;
    let cm;
    while ((cm = cellRe.exec(d)) !== null) {
      const x = Number(cm[1]);
      const y = Number(cm[2]);
      const w = Number(cm[3]);
      const h = Number(cm[4]);
      if (w > 0 && h > 0) rects.push({ x, y, w, h });
    }
  }

  assert.ok(rects.length > 50, `Expected QR dark modules in SVG, found only ${rects.length} shapes`);

  // 推断单个模块边长（取最小正高/正宽）
  const unit = Math.min(...rects.map((r) => Math.min(r.w, r.h)));
  assert.ok(unit > 0, 'Module size must be positive');

  let minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
  const darkCells = new Set();
  for (const r of rects) {
    const c0 = Math.round(r.x / unit);
    const r0 = Math.round(r.y / unit);
    const cols = Math.round(r.w / unit);
    const rows = Math.round(r.h / unit);
    for (let dr = 0; dr < rows; dr++) {
      for (let dc = 0; dc < cols; dc++) {
        const rr = r0 + dr;
        const cc = c0 + dc;
        darkCells.add(`${rr},${cc}`);
        if (cc < minC) minC = cc;
        if (cc > maxC) maxC = cc;
        if (rr < minR) minR = rr;
        if (rr > maxR) maxR = rr;
      }
    }
  }

  const width = maxC - minC + 1;
  const height = maxR - minR + 1;
  assert.equal(width, height, `Trimmed QR matrix must be square, got ${width}x${height}`);
  const size = width;
  const matrix = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => (darkCells.has(`${minR + r},${minC + c}`) ? 1 : 0))
  );
  return { size, matrix, quietZone: minC };
}

/**
 * 依据 ISO/IEC 18004 校验矩阵结构、格式信息 BCH、版本信息，并在支持的版本内完整解码 Byte Mode 字符串。
 */
export function verifyAndDecodeQrSvg(svg, expectedText = null) {
  const { size, matrix, quietZone } = extractQrMatrixFromSvg(svg);
  assert.equal((size - 17) % 4, 0, `Invalid QR matrix size ${size} (must be 21 + 4*(v-1))`);
  const version = (size - 17) / 4;
  assert.ok(version >= 1 && version <= 40, `Invalid QR version ${version}`);

  // 1. 校验 3 个 7x7 Finder Patterns 与 1px 白边分隔符
  const checkFinder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const isSeparator = r === -1 || r === 7 || c === -1 || c === 7;
        const isDark = !isSeparator && (
          r === 0 || r === 6 || c === 0 || c === 6 ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        assert.equal(matrix[rr][cc], isDark ? 1 : 0, `Finder mismatch at (${rr},${cc}) for finder (${top},${left})`);
      }
    }
  };
  checkFinder(0, 0);
  checkFinder(0, size - 7);
  checkFinder(size - 7, 0);

  // 2. 校验 Timing Patterns（第 6 行和第 6 列）
  for (let i = 8; i < size - 8; i++) {
    const expected = i % 2 === 0 ? 1 : 0;
    assert.equal(matrix[6][i], expected, `Horizontal timing mismatch at (6,${i})`);
    assert.equal(matrix[i][6], expected, `Vertical timing mismatch at (${i},6)`);
  }

  // 3. 校验 Dark Module
  assert.equal(matrix[size - 8][8], 1, `Dark module missing at (${size - 8},8)`);

  // 4. 校验 Alignment Patterns
  const centers = ALIGNMENT_CENTERS[version] || [];
  const isFinderOverlap = (r, c) =>
    (r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8);
  for (const cr of centers) {
    for (const cc of centers) {
      if (isFinderOverlap(cr, cc)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const want = Math.max(Math.abs(dr), Math.abs(dc)) === 1 ? 0 : 1;
          assert.equal(matrix[cr + dr][cc + dc], want, `Alignment mismatch at (${cr + dr},${cc + dc})`);
        }
      }
    }
  }

  // 5. 读取并校验两份 Format Info（BCH(15,5)）
  const readFormatA = () => {
    const coords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    let bits = 0;
    for (const [r, c] of coords) bits = (bits << 1) | matrix[r][c];
    return bits ^ 0x5412;
  };
  const readFormatB = () => {
    const coords = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    let bits = 0;
    for (const [r, c] of coords) bits = (bits << 1) | matrix[r][c];
    return bits ^ 0x5412;
  };
  const fmtA = readFormatA();
  const fmtB = readFormatB();
  assert.equal(fmtA, fmtB, `Format info copies disagree: 0x${fmtA.toString(16)} vs 0x${fmtB.toString(16)}`);
  assert.equal(bch15Remainder(fmtA), 0, `Invalid format info BCH checksum: 0x${fmtA.toString(16)}`);
  const ecBits = (fmtA >> 13) & 0x3;
  const maskPattern = (fmtA >> 10) & 0x7;
  const ecLevel = FORMAT_EC_LEVEL[ecBits];
  assert.ok(ecLevel, `Unknown EC level bits: ${ecBits}`);

  // 6. version >= 7 时校验两份 Version Info（BCH(18,6)）
  if (version >= 7) {
    let verA = 0;
    let verB = 0;
    for (let bit = 17; bit >= 0; bit--) {
      const i = Math.floor(bit / 3);
      const j = bit % 3;
      verA = (verA << 1) | matrix[size - 11 + j][i];
      verB = (verB << 1) | matrix[i][size - 11 + j];
    }
    assert.equal(verA, verB, `Version info copies disagree: 0x${verA.toString(16)} vs 0x${verB.toString(16)}`);
    assert.equal(bch18Remainder(verA), 0, `Invalid version info BCH checksum: 0x${verA.toString(16)}`);
    assert.equal(verA >> 12, version, `Version info encodes v${verA >> 12}, expected v${version}`);
  }

  // 7. 标记功能区并去掩码读取码字流，解码 Byte Mode payload
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const markRect = (r0, c0, r1, c1) => {
    for (let r = Math.max(0, r0); r <= Math.min(size - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(size - 1, c1); c++) isFunc[r][c] = 1;
    }
  };
  markRect(0, 0, 8, 8);
  markRect(0, size - 8, 8, size - 1);
  markRect(size - 8, 0, size - 1, 8);
  for (let i = 0; i < size; i++) {
    isFunc[6][i] = 1;
    isFunc[i][6] = 1;
  }
  for (const cr of centers) {
    for (const cc of centers) {
      if (!isFinderOverlap(cr, cc)) markRect(cr - 2, cc - 2, cr + 2, cc + 2);
    }
  }
  if (version >= 7) {
    markRect(0, size - 11, 5, size - 9);
    markRect(size - 11, 0, size - 9, 5);
  }

  const rawBits = [];
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (isFunc[row][c]) continue;
        const bit = matrix[row][c] ^ (maskBit(maskPattern, row, c) ? 1 : 0);
        rawBits.push(bit);
      }
    }
    upward = !upward;
  }

  const codewords = [];
  for (let i = 0; i + 8 <= rawBits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | rawBits[i + k];
    codewords.push(b);
  }

  // 脱交织提取数据码字
  let decodedText = null;
  const rsSpec = QR_RS_TABLE[version]?.[ecLevel];
  if (rsSpec) {
    const [totalCw, ecPerBlock, numBlocks] = rsSpec;
    assert.ok(codewords.length >= totalCw, `Not enough codewords: ${codewords.length} < ${totalCw}`);
    const totalDataCw = totalCw - ecPerBlock * numBlocks;
    const shortBlockDataLen = Math.floor(totalDataCw / numBlocks);
    const numLongBlocks = totalDataCw % numBlocks;
    const numShortBlocks = numBlocks - numLongBlocks;
    const blocks = Array.from({ length: numBlocks }, () => []);
    let idx = 0;
    for (let i = 0; i < shortBlockDataLen; i++) {
      for (let b = 0; b < numBlocks; b++) blocks[b].push(codewords[idx++]);
    }
    for (let b = numShortBlocks; b < numBlocks; b++) {
      blocks[b].push(codewords[idx++]);
    }
    const dataBytes = blocks.flat();
    // 读取比特流解码 Byte Mode (0100)
    let bitPos = 0;
    const readBits = (n) => {
      let val = 0;
      for (let i = 0; i < n; i++) {
        const byteIdx = bitPos >> 3;
        const bitOff = 7 - (bitPos & 7);
        val = (val << 1) | ((dataBytes[byteIdx] >> bitOff) & 1);
        bitPos++;
      }
      return val;
    };
    const mode = readBits(4);
    if (mode === 0b0100) {
      const countBits = version <= 9 ? 8 : 16;
      const len = readBits(countBits);
      const out = Buffer.alloc(len);
      for (let i = 0; i < len; i++) out[i] = readBits(8);
      decodedText = out.toString('utf8');
    }
  }

  if (expectedText !== null) {
    assert.equal(decodedText, expectedText, `Decoded QR Byte-Mode payload does not match expected text (v${version}, EC=${ecLevel}, mask=${maskPattern})`);
  }

  return { version, size, ecLevel, maskPattern, quietZone, decodedText };
}

async function importOptional(relPath) {
  const abs = join(PKG_DIR, relPath);
  if (!existsSync(abs)) return null;
  return import(pathToFileURL(abs).href);
}

// ---------------------------------------------------------------------------
// 1. 协议黄金向量自洽校验（始终运行，不依赖作者尚未落地的模块）
// ---------------------------------------------------------------------------
describe('mobile-link protocol golden vectors (self-check)', () => {
  it('derives deterministic Ed25519 keys, fingerprints, safety codes, and linkDigest vectors', () => {
    const dPub = deriveEd25519Pub32(GOLDEN.desktopSeed);
    const pPub = deriveEd25519Pub32(GOLDEN.phoneSeed);
    assert.equal(Buffer.from(dPub).toString('hex'), GOLDEN.desktopPubHex);
    assert.equal(Buffer.from(dPub).toString('base64url'), GOLDEN.desktopPubB64Url);
    assert.equal(Buffer.from(pPub).toString('hex'), GOLDEN.phonePubHex);
    assert.equal(refFingerprint(dPub), GOLDEN.desktopFingerprint);
    assert.equal(refFingerprint(GOLDEN.zeroKey), GOLDEN.zeroFingerprint);
    assert.deepEqual(refSafetyCode(dPub, pPub), GOLDEN.safetyDesktopPhone);
    assert.notDeepEqual(refSafetyCode(pPub, dPub), GOLDEN.safetyDesktopPhone);
    assert.deepEqual(refSafetyCode(GOLDEN.zeroKey, GOLDEN.seqKey), GOLDEN.safetyZeroSeq);
    for (const vec of GOLDEN.digestVectors) {
      assert.equal(refLinkDigest(vec.input), vec.expected);
    }
  });

  it('verifies deflateRaw framing golden payload behavior', () => {
    const repeated = Buffer.from(JSON.stringify({ items: Array.from({ length: 200 }, () => ({ text: 'hello world' })) }));
    assert.ok(repeated.length >= 1024);
    const compressed = deflateRawSync(repeated, { level: 3 });
    assert.ok(compressed.length + 16 < repeated.length);
    assert.deepEqual(inflateRawSync(compressed), repeated);
  });
});

// ---------------------------------------------------------------------------
// 2. 插件清单与 settings.mjs 验收
// ---------------------------------------------------------------------------
describe('mobile-link plugin manifest & settings.mjs', () => {
  it('validates module.json aligns with agy-max optional-pack plugin schema', () => {
    const manifestPath = join(PKG_DIR, 'module.json');
    assert.equal(existsSync(manifestPath), true, 'module.json must exist');
    const raw = readFileSync(manifestPath, 'utf8');
    assert.equal(raw.includes('\u00b7'), false, 'module.json must not contain U+00B7 middle dot');
    const manifest = JSON.parse(raw);
    assert.equal(manifest.id, 'mobile-link');
    assert.equal(manifest.category, 'optional-pack');
    assert.equal(manifest.defaultInstalled, false);
    assert.ok(typeof manifest.coreRange === 'string' && manifest.coreRange.startsWith('>='), 'coreRange required');
    assert.equal(manifest.serverEntry, './service.mjs');
    assert.equal(manifest.settingsSchema, './settings.mjs');
    assert.deepEqual(manifest.clientScripts, ['mobile-link.js']);
    assert.deepEqual(manifest.dataFiles, ['mobile-link.json', 'mobile-uploads', 'mobile-downloads-tmp']);
    for (const locale of ['zh-CN', 'zh-TW', 'en']) {
      assert.ok(manifest.displayName?.[locale], `displayName.${locale} required`);
      assert.ok(manifest.description?.[locale], `description.${locale} required`);
    }
  });

  it('validates settings.mjs defaults, single top-level array export, and validators', async () => {
    const mod = await import('./settings.mjs');
    const topArrays = Object.entries(mod).filter(([, v]) => Array.isArray(v)).map(([k]) => k);
    assert.deepEqual(topArrays, ['MOBILE_LINK_KEYS'], 'MOBILE_LINK_KEYS must be the only top-level Array export');

    assert.equal(mod.MOBILE_LINK_DEFAULTS.mobileLinkEnabled, false);
    assert.equal(mod.MOBILE_LINK_DEFAULTS.mobileLinkRelayMode, 'direct');
    assert.equal(mod.MOBILE_LINK_DEFAULTS.mobileLinkDirectPort, 47200);
    assert.deepEqual(mod.MOBILE_LINK_DEFAULTS.mobileLinkRelays, ['https://relay-hk1.baocode.dev']);
    assert.equal(mod.MOBILE_LINK_DEFAULTS.mobileLinkDiscoverable, true);

    assert.equal(mod.parseRelayUrl('relay-hk1.baocode.dev'), 'https://relay-hk1.baocode.dev');
    assert.equal(mod.parseRelayUrl('https://relay.example.com:8443/'), 'https://relay.example.com:8443');
    assert.equal(mod.parseRelayUrl('ftp://bad.example.com'), null);
    assert.equal(mod.parseRelayUrl('https://user:pass@relay.example.com'), null);
    assert.equal(mod.parseRelayUrl('https://relay.example.com/path'), null);

    assert.equal(mod.parsePublicAddress('203.0.113.7')?.withDefaultPort(47200), '203.0.113.7:47200');
    assert.equal(mod.parsePublicAddress('203.0.113.7:50000')?.withDefaultPort(47200), '203.0.113.7:50000');
    assert.equal(mod.parsePublicAddress('home.ddns.example')?.withDefaultPort(47200), 'home.ddns.example:47200');
    assert.equal(mod.parsePublicAddress('[2001:db8::1]:47200')?.isIpv6, true);
    assert.equal(mod.parsePublicAddress('https://home.ddns.example'), null);
    assert.equal(mod.parsePublicAddress('999.1.1.1'), null);

    const normalized = mod.normalizeMobileLinkConfig({
      enabled: true,
      relayMode: 'pinned',
      directPort: '47200',
      relays: ['relay.custom.dev', 'bad url'],
      publicAddress: 'my.home.net:47200',
      discoverable: false,
      deviceName: '  My\x00Mac  ',
    });
    assert.equal(normalized.mobileLinkEnabled, true);
    assert.equal(normalized.mobileLinkRelayMode, 'custom');
    assert.equal(normalized.mobileLinkDirectPort, 47200);
    assert.deepEqual(normalized.mobileLinkRelays, ['https://relay.custom.dev']);
    assert.equal(normalized.mobileLinkPublicAddress, 'my.home.net:47200');
    assert.equal(normalized.mobileLinkDiscoverable, false);
    assert.equal(normalized.mobileLinkDeviceName, 'MyMac');
  });
});

// ---------------------------------------------------------------------------
// 3. transport.mjs 验收
// ---------------------------------------------------------------------------
describe('mobile-link transport.mjs', () => {
  it('enforces lazy dynamic import of @number0/iroh and zero forbidden patterns', () => {
    for (const file of ['settings.mjs', 'transport.mjs', 'pairing.mjs', 'link-peer.mjs']) {
      const src = readFileSync(join(PKG_DIR, file), 'utf8');
      assert.equal(src.includes('\u00b7'), false, `${file} must not contain U+00B7`);
      assert.equal(/(?:from|import)\s*\(?['"]\.\.\//.test(src), false, `${file} must not use parent-relative ../ imports`);
      assert.equal(/^\s*import\b[^'"]*['"]@number0\/iroh['"]/m.test(src), false, `${file} must NOT statically import @number0/iroh at top level`);
    }
  });

  it('validates 5-byte framing, raw-deflate threshold, random noise, and 32MB/zip-bomb guards', async () => {
    const tr = await import('./transport.mjs');
    assert.equal(tr.LINK_ALPN, GOLDEN.alpn);
    assert.equal(tr.MAX_FRAME_BYTES, GOLDEN.maxMessage);
    assert.equal(tr.FRAME_HEADER_BYTES, GOLDEN.frameHeaderBytes);

    // Empty raw frame
    const emptyFrame = tr.encodeFrame(Buffer.alloc(0), { raw: true });
    assert.deepEqual(emptyFrame, Buffer.from([0, 0, 0, 0, 0]));
    assert.deepEqual(tr.decodeFrameHeader(emptyFrame), { length: 0, flags: 0 });
    assert.deepEqual(tr.decodeFrame(emptyFrame), { flags: 0, payload: Buffer.alloc(0) });

    // Short JSON stays uncompressed
    const shortPayload = Buffer.from('{"id":1,"m":"state"}', 'utf8');
    const shortFrame = tr.encodeFrame(shortPayload);
    assert.equal(shortFrame.readUInt32BE(0), shortPayload.length);
    assert.equal(shortFrame[4], 0);
    assert.deepEqual(tr.decodeFrame(shortFrame).payload, shortPayload);

    // Long compressible JSON gets deflated (flags=1) and matches raw deflate
    const longJson = Buffer.from(JSON.stringify({ items: Array.from({ length: 400 }, () => ({ t: 'text', text: 'hello world' })) }), 'utf8');
    const longFrame = tr.encodeFrame(longJson);
    assert.equal(longFrame[4], 1, 'Expected deflated flag bit 0 to be set');
    assert.ok(longFrame.length - 5 + 16 <= longJson.length);
    assert.deepEqual(inflateRawSync(longFrame.subarray(5)), longJson);
    assert.deepEqual(tr.decodeFrame(longFrame).payload, longJson);

    // Raw mode skips compression
    const rawLong = tr.encodeFrame(longJson, { raw: true });
    assert.equal(rawLong[4], 0);
    assert.equal(rawLong.length, 5 + longJson.length);

    // Incompressible pseudo-random bytes stay uncompressed (flags=0)
    let x = 1;
    const noise = Buffer.alloc(4096);
    for (let i = 0; i < noise.length; i++) {
      x ^= (x << 13) >>> 0;
      x ^= x >>> 17;
      x ^= (x << 5) >>> 0;
      noise[i] = x & 0xff;
    }
    const noiseFrame = tr.encodeFrame(noise);
    assert.equal(noiseFrame[4], 0);
    assert.deepEqual(tr.decodeFrame(noiseFrame).payload, noise);

    // Header over 32MB refused
    const badHeader = Buffer.alloc(5);
    badHeader.writeUInt32BE(GOLDEN.maxMessage + 1, 0);
    assert.throws(() => tr.decodeFrameHeader(badHeader), RangeError);

    // Payload over 32MB refused
    assert.throws(() => tr.encodeFrame(Buffer.alloc(GOLDEN.maxMessage + 1)), RangeError);

    // Truncated frame refused
    assert.throws(() => tr.decodeFrame(shortFrame.subarray(0, shortFrame.length - 1)), RangeError);

    // Zip bomb (40MB of deflated zeros) refused by maxOutputLength guard
    const bomb = deflateRawSync(Buffer.alloc(40 * 1024 * 1024), { level: 9 });
    assert.ok(bomb.length < 100_000, 'Bomb should compress to small wire body');
    assert.throws(() => tr.decodeFrameBody(1, bomb), RangeError);
  });

  it('validates LAN address classification, path classification, address selection, and mDNS advertiser', async () => {
    const tr = await import('./transport.mjs');
    for (const lan of [
      '10.0.0.1:47100', '192.168.1.5:47100', '172.16.0.2:47100', '172.31.255.1:47100',
      '100.64.0.1:47100', '127.0.0.1:47100', '169.254.1.2:47100',
      '[::1]:47100', '[fd12::1]:47100', '[fe80::1]:47100',
    ]) {
      assert.equal(tr.isLanAddress(lan), true, `Expected ${lan} to be LAN`);
    }
    for (const nonLan of [
      '203.0.113.7:47100', '[2001:db8::7]:47100', '10.home.ddns.net:47100',
      '192.168.foo.bar:47100', '10.300.0.1:47100', '[::1', '',
    ]) {
      assert.equal(tr.isLanAddress(nonLan), false, `Expected ${nonLan} NOT to be LAN`);
    }

    assert.equal(tr.classifyPath([{ isSelected: true, isRelay: true, remoteAddr: 'https://relay-hk1.baocode.dev', rttMs: 42.6 }]).kind, 'relay');
    assert.equal(tr.classifyPath([{ isSelected: true, isRelay: true, remoteAddr: 'https://relay-hk1.baocode.dev', rttMs: 42.6 }]).rttMs, 43);
    assert.equal(tr.classifyPath([{ isSelected: true, isRelay: false, remoteAddr: '192.168.1.8:47100', rttMs: 2.2 }]).kind, 'lan');
    assert.equal(tr.classifyPath([{ isSelected: true, isRelay: false, remoteAddr: '203.0.113.8:47100', rttMs: 18 }]).kind, 'direct');
    assert.equal(tr.classifyPath([]).kind, 'none');

    // Public/DDNS address survives even when many LAN adapters exist
    const sel = tr.selectAdvertiseAddrs({
      discoveredAddrs: Array.from({ length: 10 }, (_, i) => `192.168.10.${i + 1}:47100`),
      publicAddress: 'my.home.ddns.net',
      directPort: 47100,
      limit: 6,
    });
    assert.equal(sel.addrs.length, 6);
    assert.equal(sel.addrs.includes('my.home.ddns.net:47100'), true);

    // Non-macOS advertiser is a safe no-op
    const linuxAdv = tr.createLanAdvertiser({ platform: 'linux' });
    assert.deepEqual(linuxAdv.start({ name: 'Box', publicKey: deriveEd25519Pub32(GOLDEN.desktopSeed), port: 47100, pairing: true }), { active: false, supported: false });

    // macOS advertiser calls dns-sd -R with v=2 k=<b64u> p=1 and cleans up on stop
    const spawned = [];
    const macAdv = tr.createLanAdvertiser({
      platform: 'darwin',
      spawnFn(cmd, args) {
        const proc = { cmd, args, exitCode: null, killed: false, kill(sig) { this.killed = sig; this.exitCode = 0; }, on() {}, unref() {} };
        spawned.push(proc);
        return proc;
      },
    });
    const dPub = deriveEd25519Pub32(GOLDEN.desktopSeed);
    const res = macAdv.start({ name: 'MyMac', publicKey: dPub, port: 47100, pairing: true });
    assert.equal(res.active, true);
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].cmd, 'dns-sd');
    assert.deepEqual(spawned[0].args, ['-R', 'MyMac', '_baocode._tcp', 'local', '47100', 'v=2', `k=${GOLDEN.desktopPubB64Url}`, 'p=1']);
    macAdv.stop();
    assert.equal(spawned[0].killed, 'SIGTERM');
  });

  it('supports DI endpointFactory for direct vs relay switching and real @number0/iroh QUIC loopback', async () => {
    const tr = await import('./transport.mjs');
    const { LinkPeer } = await import('./link-peer.mjs');

    // DI test for direct vs custom relay config
    const seenOpts = [];
    const fakeFactory = async (opts) => {
      seenOpts.push(opts);
      return {
        id: () => ({ toBytes: () => Array.from(deriveEd25519Pub32(GOLDEN.desktopSeed)) }),
        boundSockets: () => [opts.bindAddr || '0.0.0.0:55123'],
        addr: () => ({ directAddresses: () => ['192.168.1.9:47200'], relayUrl: () => opts.relays[0] || null }),
        acceptNext: () => new Promise(() => {}),
        close: async () => {},
      };
    };

    const tDirect = tr.createLinkTransport({
      secretKey: GOLDEN.desktopSeed,
      relayMode: 'direct',
      discoverable: false,
      endpointFactory: fakeFactory,
    });
    const infoDirect = await tDirect.start();
    assert.equal(infoDirect.direct, true);
    assert.deepEqual(infoDirect.activeRelays, []);
    assert.equal(seenOpts[0].bindAddr, '0.0.0.0:47200', 'Default directPort must bind 0.0.0.0:47200');
    await tDirect.stop();

    const tRelay = tr.createLinkTransport({
      secretKey: GOLDEN.desktopSeed,
      relayMode: 'custom',
      relays: ['https://relay.custom.test'],
      discoverable: false,
      endpointFactory: fakeFactory,
    });
    const infoRelay = await tRelay.start();
    assert.equal(infoRelay.direct, false);
    assert.deepEqual(infoRelay.activeRelays, ['https://relay.custom.test']);
    assert.equal(seenOpts[1].bindAddr, null);
    await tRelay.stop();

    // Real @number0/iroh dual-endpoint QUIC + ALPN baocode/link/2 handshake + compressed frame + bulk stream
    // (runs whenever @number0/iroh is present locally; clean CI without preinstalled optional native binary skips gracefully)
    const hasLocalIroh = existsSync(join(REPO_ROOT, 'node_modules', '@number0', 'iroh'));
    if (hasLocalIroh) {
      const serverPort = 47290 + Math.floor(Math.random() * 500);
      const serverTr = tr.createLinkTransport({
        secretKey: GOLDEN.desktopSeed,
        relayMode: 'direct',
        directPort: serverPort,
        discoverable: false,
        pluginRoot: REPO_ROOT,
      });
      const clientTr = tr.createLinkTransport({
        secretKey: GOLDEN.phoneSeed,
        relayMode: 'direct',
        directPort: serverPort + 1,
        discoverable: false,
        pluginRoot: REPO_ROOT,
      });

      try {
        const serverInfo = await serverTr.start();
        const clientInfo = await clientTr.start();
        assert.equal(serverInfo.id, GOLDEN.desktopPubHex, 'iroh EndpointId must match pure-JS Ed25519 pubkey derivation');
        assert.equal(clientInfo.id, GOLDEN.phonePubHex);

        const serverPeerPromise = new Promise((resolve, reject) => {
          serverTr.onConnection((conn) => {
            LinkPeer.accept(conn, {
              onRequest: async (method, params, ctx) => {
                if (method === 'state') return { ok: true, echo: params.n, bulk: ctx.bulk };
                if (method === 'read') return { text: 'A'.repeat(20_000), bulk: ctx.bulk };
                return null;
              },
            }).then(resolve, reject);
          });
        });

        const dialAddr = `127.0.0.1:${serverInfo.port}`;
        const clientConn = await clientTr.connect(serverInfo.id, { addrs: [dialAddr] });
        const clientPeer = await LinkPeer.connect(clientConn);
        assert.equal(clientPeer.remote, GOLDEN.desktopPubHex);

        // QUIC openBi() lazily emits STREAM frame on first write, so issue first RPC before awaiting server accept
        const [stateRes, serverPeer] = await Promise.all([
          clientPeer.call('state', { n: 42 }),
          serverPeerPromise,
        ]);
        assert.equal(serverPeer.remote, GOLDEN.phonePubHex);
        assert.deepEqual(stateRes, { ok: true, echo: 42, bulk: false });

        const readRes = await clientPeer.call('read', { path: 'big.txt' });
        assert.equal(readRes.bulk, true);
        assert.equal(readRes.text.length, 20_000);

        clientPeer.close();
        serverPeer.close();
      } finally {
        await clientTr.stop();
        await serverTr.stop();
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4. pairing.mjs 验收
// ---------------------------------------------------------------------------
describe('mobile-link pairing.mjs', () => {
  it('matches BaoCode golden vectors for Ed25519 identity, fingerprint, 4x3 safetyCode, and baocode://pair URI', async () => {
    const p = await import('./pairing.mjs');
    const dId = p.identityFromPrivateKey(GOLDEN.desktopSeed);
    const pId = p.identityFromPrivateKey(GOLDEN.phoneSeed);

    assert.equal(dId.id, GOLDEN.desktopPubHex);
    assert.equal(dId.publicKeyB64, GOLDEN.desktopPubB64Url);
    assert.equal(dId.fingerprint, GOLDEN.desktopFingerprint);
    assert.equal(pId.id, GOLDEN.phonePubHex);
    assert.equal(p.fingerprintOf(GOLDEN.zeroKey), GOLDEN.zeroFingerprint);

    // 4x3 safety code exact byte alignment & desktop-first ordering sensitivity
    assert.deepEqual(p.safetyCode(dId.publicKey, pId.publicKey), GOLDEN.safetyDesktopPhone);
    assert.notDeepEqual(p.safetyCode(pId.publicKey, dId.publicKey), GOLDEN.safetyDesktopPhone);
    assert.deepEqual(p.safetyCode(GOLDEN.zeroKey, GOLDEN.seqKey), GOLDEN.safetyZeroSeq);
    assert.equal(p.formatSafetyCode(GOLDEN.safetyDesktopPhone), '115  453  501  176');

    // base64url unpadded encode/decode
    assert.equal(p.encodeKey(dId.publicKey).includes('='), false);
    assert.deepEqual(p.decodeKey(p.encodeKey(dId.publicKey)), dId.publicKey);
    assert.throws(() => p.decodeKey('not valid base64!!!'));

    // PairingOffer URI encode + parse (direct mode sets d: true and r: [])
    const offer = p.createPairingOffer({
      name: 'Dev Mac',
      key: dId.publicKey,
      token: GOLDEN.token16,
      expiresAt: 1790000000 * 1000,
      relays: ['https://relay-hk1.baocode.dev'],
      addrs: ['192.168.1.10:47100'],
      direct: true,
    });
    assert.ok(offer.uri.startsWith('baocode://pair?d='));
    const rawJson = JSON.parse(Buffer.from(p.decodeKey(new URL(offer.uri).searchParams.get('d'))).toString('utf8'));
    assert.deepEqual(rawJson, {
      v: 2,
      n: 'Dev Mac',
      k: GOLDEN.desktopPubB64Url,
      t: GOLDEN.token16B64Url,
      x: 1790000000,
      r: [],
      a: ['192.168.1.10:47100'],
      d: true,
    });
    const parsed = p.parsePairingOfferUri(offer.uri);
    assert.equal(parsed.name, 'Dev Mac');
    assert.equal(parsed.id, GOLDEN.desktopPubHex);
    assert.equal(parsed.direct, true);
    assert.deepEqual(parsed.relays, []);
    assert.deepEqual(parsed.addrs, ['192.168.1.10:47100']);

    // Older v1 pairing code throws PAIRING_VERSION
    const v1Uri = `baocode://pair?d=${p.encodeKey(Buffer.from(JSON.stringify({ v: 1, n: 'Old' })))}`;
    assert.throws(
      () => p.parsePairingOfferUri(v1Uri),
      (err) => err.code === 'PAIRING_VERSION' && err.version === 1 && err.older === true
    );
  });

  it('enforces 0600 storage, token expiry/constant-time check, busy guard, and LAN approve/reject state machine', async () => {
    const p = await import('./pairing.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'mobile-link-pair-'));
    try {
      let fakeNow = 1_750_000_000_000;
      const mgr = p.createPairingManager({ dataDir: dir, now: () => fakeNow });
      const loaded = mgr.load();
      assert.equal(loaded.identity.id.length, 64);
      // Lazy persistence: load() on an empty dir keeps identity in memory without touching disk yet
      assert.equal(existsSync(join(dir, 'mobile-link.json')), false, 'load() must not write mobile-link.json until persisted');
      mgr.ensurePersisted();
      assert.equal(existsSync(join(dir, 'mobile-link.json')), true, 'ensurePersisted() must write mobile-link.json');

      if (process.platform !== 'win32') {
        const mode = statSync(join(dir, 'mobile-link.json')).mode & 0o777;
        assert.equal(mode, 0o600, `mobile-link.json must have 0600 permissions, got 0${mode.toString(8)}`);
      }

      // Reload preserves identity
      const mgr2 = p.createPairingManager({ dataDir: dir, now: () => fakeNow });
      assert.equal(mgr2.getIdentity().id, loaded.identity.id);

      const phone1 = p.generateIdentity();
      const phone2 = p.generateIdentity();
      const deviceInfo = { name: 'Mac', kind: 'mac', system: 'macOS', relays: [], addrs: ['192.168.1.5:47100'], direct: true };

      // Unpaired phone without token -> unpaired; LAN request while not pairing -> notPairing
      assert.throws(() => mgr.handleHello({ connId: 'c1', remoteKey: phone1.publicKey, params: { name: 'P1' }, deviceInfo }), (e) => e.code === 'unpaired');
      assert.throws(() => mgr.handleHello({ connId: 'c1', remoteKey: phone1.publicKey, params: { name: 'P1', request: true }, deviceInfo }), (e) => e.code === 'notPairing');

      // Begin pairing with 60s TTL
      const offer = mgr.beginPairing({ name: 'Mac', addrs: ['192.168.1.5:47100'], direct: true, ttlMs: 60_000 });
      const tokenB64 = p.encodeKey(offer.token);

      // Bad token -> badToken
      assert.throws(
        () => mgr.handleHello({ connId: 'c1', remoteKey: phone1.publicKey, params: { name: 'P1', token: p.encodeKey(Buffer.alloc(16, 0xff)) }, deviceInfo }),
        (e) => e.code === 'badToken'
      );

      // Expired token -> badToken
      fakeNow += 61_000;
      assert.equal(mgr.getOffer(), null);
      assert.throws(
        () => mgr.handleHello({ connId: 'c1', remoteKey: phone1.publicKey, params: { name: 'P1', token: tokenB64 }, deviceInfo }),
        (e) => e.code === 'badToken'
      );

      // Fresh offer + valid token + concurrent busy check + confirm
      const offer2 = mgr.beginPairing({ name: 'Mac', addrs: ['192.168.1.5:47100'], direct: true, ttlMs: 60_000 });
      const helloRes = mgr.handleHello({ connId: 'c1', remoteKey: phone1.publicKey, params: { name: 'Pixel', system: 'Android 14', token: p.encodeKey(offer2.token) }, deviceInfo });
      assert.equal(helloRes.paired, false);
      assert.equal(helloRes.pairing, true);
      assert.equal(helloRes.needsApproval, false);
      assert.deepEqual(mgr.getPending().codeGroups, p.safetyCode(loaded.identity.publicKey, phone1.publicKey));

      // Second phone while first pending -> busy
      assert.throws(
        () => mgr.handleHello({ connId: 'c2', remoteKey: phone2.publicKey, params: { name: 'iPhone', token: p.encodeKey(offer2.token) }, deviceInfo }),
        (e) => e.code === 'busy'
      );

      const confirmRes = await mgr.handleConfirm({ connId: 'c1', deviceInfo });
      assert.equal(confirmRes.paired, true);
      assert.equal(mgr.isPaired(phone1.id), true);
      assert.equal(mgr.getPending(), null);
      assert.equal(mgr.getOffer(), null);

      // Already paired phone reconnects without token
      const reconn = mgr.handleHello({ connId: 'c1-re', remoteKey: phone1.publicKey, params: { name: 'Pixel', system: 'Android 14', ack: true }, deviceInfo });
      assert.equal(reconn.paired, true);
      assert.equal(reconn.acks, true);

      // LAN request flow: reject path
      mgr.beginPairing({ name: 'Mac', addrs: ['192.168.1.5:47100'], direct: true, ttlMs: 60_000 });
      const lanHello1 = mgr.handleHello({ connId: 'c-lan-1', remoteKey: phone2.publicKey, params: { name: 'iPhone', system: 'iOS 18', request: true }, deviceInfo });
      assert.equal(lanHello1.needsApproval, true);
      assert.equal(lanHello1.response.approval, true);
      const pendingRejectPromise = mgr.handleConfirm({ connId: 'c-lan-1', deviceInfo });
      mgr.rejectPending();
      await assert.rejects(pendingRejectPromise, (e) => e.code === 'rejected');
      assert.equal(mgr.isPaired(phone2.id), false);

      // LAN request flow: approve path
      mgr.beginPairing({ name: 'Mac', addrs: ['192.168.1.5:47100'], direct: true, ttlMs: 60_000 });
      mgr.handleHello({ connId: 'c-lan-2', remoteKey: phone2.publicKey, params: { name: 'iPhone', system: 'iOS 18', request: true }, deviceInfo });
      const pendingApprovePromise = mgr.handleConfirm({ connId: 'c-lan-2', deviceInfo });
      const approved = mgr.approvePending();
      assert.equal(approved.approved, true);
      assert.equal(approved.completed, true);
      const lanDone = await pendingApprovePromise;
      assert.equal(lanDone.paired, true);
      assert.equal(mgr.isPaired(phone2.id), true);

      // Unpair phone1
      assert.equal(mgr.unpairPhone(phone1.id).removed, true);
      assert.equal(mgr.isPaired(phone1.id), false);
      mgr.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 5. link-peer.mjs 验收
// ---------------------------------------------------------------------------
describe('mobile-link link-peer.mjs', () => {
  it('separates control and bulk streams, propagates events/errors, and aligns linkDigest & LinkSessionSlimmer', async () => {
    const lp = await import('./link-peer.mjs');
    const tr = await import('./transport.mjs');

    // Golden linkDigest vectors
    for (const vec of GOLDEN.digestVectors) {
      assert.equal(lp.linkDigest(vec.input), vec.expected);
    }

    // LinkSessionSlimmer + LinkSessionMirror partial + single-string append round-trip
    const slimmer = new lp.LinkSessionSlimmer();
    const mirror = new lp.LinkSessionMirror();

    const u1 = {
      session: 's1',
      start: 0,
      count: 2,
      items: [
        { t: 'user', text: 'hi' },
        { t: 'text', text: 'Hello' },
      ],
      live: true,
      interaction: { t: 'approval', id: 'req-1', title: 'Run', tool: 'bash' },
      choices: [{ kind: 'model', selected: 'm1', options: [{ id: 'm1', label: 'M1' }] }],
      changes: [],
    };
    const w1 = slimmer.encode(u1, { full: true });
    assert.equal(w1.partial, undefined);
    assert.equal(w1.append, undefined);
    const m1 = mirror.apply(w1);
    assert.equal(m1.count, 2);
    assert.equal(m1.items[1].text, 'Hello');

    // Second update: only item[1].text appends ", world!" and interaction clears to null
    const u2 = {
      ...u1,
      start: 1,
      count: 2,
      items: [{ t: 'text', text: 'Hello, world!' }],
      interaction: null,
    };
    const w2 = slimmer.encode(u2, { before: u1.items[1] });
    assert.equal(w2.partial, true);
    assert.deepEqual(w2.append, { index: 1, path: ['text'], text: ', world!' });
    assert.equal(w2.start, 2);
    assert.deepEqual(w2.items, []);
    assert.equal(w2.interaction, null);
    assert.equal('choices' in w2, false, 'Unchanged choices must be omitted in partial update');
    assert.equal('live' in w2, false, 'Unchanged live must be omitted in partial update');

    const m2 = mirror.apply(w2);
    assert.equal(m2.start, 1);
    assert.equal(m2.count, 2);
    assert.equal(m2.items[0].text, 'Hello, world!');
    assert.equal(m2.interaction, undefined);
    assert.equal(m2.live, true);
    assert.deepEqual(mirror.digests('s1'), [lp.linkDigest(u1.items[0]), lp.linkDigest({ t: 'text', text: 'Hello, world!' })]);

    // Control stream vs independent bulk stream (bulk must not block control)
    const [connA, connB] = tr.createMemoryConnectionPair();
    let releaseBulk;
    const bulkHold = new Promise((r) => { releaseBulk = r; });

    const serverPeerPromise = lp.LinkPeer.accept(connA, {
      onRequest: async (method, params, ctx) => {
        if (method === 'read') {
          assert.equal(ctx.bulk, true);
          await bulkHold;
          return { text: `content:${params.path}` };
        }
        if (method === 'state') {
          assert.equal(ctx.bulk, false);
          return { ok: true };
        }
        if (method === 'saveBot') {
          throw new lp.LinkRemoteError(lp.LINK_ERRORS.unsupported, 'No bots');
        }
        throw new lp.LinkRemoteError(lp.LINK_ERRORS.unknown, `Unknown: ${method}`);
      },
    });
    const clientPeer = await lp.LinkPeer.connect(connB);
    const serverPeer = await serverPeerPromise;

    const events = [];
    clientPeer.onEvent((ev) => events.push(ev));

    // Start blocked bulk call, verify control call + events still complete immediately
    const bulkPromise = clientPeer.call('read', { path: 'a.txt' });
    const controlRes = await clientPeer.call('state', {});
    assert.deepEqual(controlRes, { ok: true });
    await serverPeer.emit('state', { seq: 1 });

    // Error propagation on bulk stream
    await assert.rejects(() => clientPeer.call('saveBot', {}), (err) => err instanceof lp.LinkRemoteError && err.code === 'unsupported');

    releaseBulk();
    assert.deepEqual(await bulkPromise, { text: 'content:a.txt' });
    assert.equal(events.length, 1);
    assert.equal(events[0].ev, 'state');

    clientPeer.close();
    serverPeer.close();
  });

  it('validates Phase 2 LinkPieces >8MB streaming download/upload, raw frames, forgery guard, early abort, and Worker IPC flow control', async () => {
    const lp = await import('./link-peer.mjs');
    const tr = await import('./transport.mjs');

    // 1. Verify LINK_LIMITS constants match BaoCode protocol
    assert.deepEqual(lp.LINK_LIMITS, {
      file: 512 * 1024,
      output: 64 * 1024,
      files: 20000,
      image: 8 * 1024 * 1024,
      avatar: 1024 * 1024,
      download: 8 * 1024 * 1024,
      upload: 8 * 1024 * 1024,
      piece: 1024 * 1024,
    });

    // 2. Verify forgery defense: plain object $pieces cannot pass LinkPeer.piecesOf
    assert.equal(lp.LinkPeer.piecesOf({ $pieces: { size: 5, bytes: [] } }), null);
    assert.equal(lp.LinkPeer.piecesOf(null), null);

    // 3. Static hygiene check on iroh-worker.mjs
    const workerSrc = readFileSync(join(PKG_DIR, 'iroh-worker.mjs'), 'utf8');
    assert.equal(workerSrc.includes('\u00b7'), false, 'iroh-worker.mjs must not contain U+00B7');
    assert.equal(/(?:from|import)\s*\(?['"]\.\.\//.test(workerSrc), false, 'iroh-worker.mjs must not use ../ imports');

    // 4. Memory pair: >8MB (9.25MB) download & uploadPieces, control stream non-blocking, forgery stripping, early rejection
    const bigSize = 9 * 1024 * 1024 + 256 * 1024;
    const bigBuf = Buffer.alloc(bigSize);
    for (let i = 0; i < bigSize; i += 4096) {
      bigBuf.writeUInt32BE(i >>> 0, i);
    }
    const bigSha = createHash('sha256').update(bigBuf).digest('hex');

    const [connA, connB] = tr.createMemoryConnectionPair();
    let seenForged = 'unset';
    const serverPromise = lp.LinkPeer.accept(connA, {
      onRequest: async (method, params) => {
        if (method === 'state') return { pong: true };
        if (method === 'upload') {
          seenForged = lp.LinkPeer.piecesOf(params);
          return { ok: true };
        }
        if (method === 'download') {
          async function* chunks() {
            // Emit 2.5MB chunks to prove LinkPeer re-slices to <= 1MB LINK_LIMITS.piece
            const step = Math.floor(2.5 * 1024 * 1024);
            for (let off = 0; off < bigBuf.length; off += step) {
              yield bigBuf.subarray(off, Math.min(off + step, bigBuf.length));
            }
          }
          return new lp.LinkPieces(bigBuf.length, chunks(), { raw: Boolean(params.raw) });
        }
        if (method === 'uploadPieces') {
          if (params.rejectEarly) {
            throw new lp.LinkRemoteError(lp.LINK_ERRORS.unsupported, 'Rejected early');
          }
          const pieces = lp.LinkPeer.piecesOf(params);
          assert.ok(pieces instanceof lp.LinkPieces, 'Expected real LinkPieces instance');
          const hash = createHash('sha256');
          let total = 0;
          for await (const chunk of pieces.bytes) {
            assert.ok(chunk.length <= lp.LINK_LIMITS.piece, `Piece exceeded 1MB: ${chunk.length}`);
            hash.update(chunk);
            total += chunk.length;
          }
          return { size: total, sha256: hash.digest('hex') };
        }
        if (method === 'badControlPieces') {
          return lp.LinkPieces.fromBuffer(Buffer.from('nope'));
        }
        throw new lp.LinkRemoteError(lp.LINK_ERRORS.unknown, method);
      },
    });
    const client = await lp.LinkPeer.connect(connB);
    const server = await serverPromise;

    // Forged $pieces on JSON bulk request must be stripped
    await client.call('upload', { name: 'a.txt', $pieces: { size: 1, $pieces: true } });
    assert.equal(seenForged, null);

    // Control stream returning LinkPieces must be rejected with failed
    await assert.rejects(() => client.call('badControlPieces', {}), (e) => e instanceof lp.LinkRemoteError && e.code === 'failed');

    // Download 9.25MB with raw: true while concurrently issuing control RPC
    const dlPieces = await client.fetch('download', { path: 'big.bin', pieces: true, raw: true });
    assert.ok(dlPieces instanceof lp.LinkPieces);
    assert.equal(dlPieces.size, bigSize);
    const dlHash = createHash('sha256');
    let dlBytes = 0;
    let dlChunks = 0;
    const ctrlPromise = client.call('state', {});
    for await (const chunk of dlPieces.bytes) {
      assert.ok(chunk.length <= lp.LINK_LIMITS.piece);
      dlHash.update(chunk);
      dlBytes += chunk.length;
      dlChunks++;
    }
    assert.equal(dlBytes, bigSize);
    assert.equal(dlChunks, 11, '9.25MB emitted in 2.5MB chunks should re-slice into 11 pieces of <=1MB');
    assert.equal(dlHash.digest('hex'), bigSha);
    assert.deepEqual(await ctrlPromise, { pong: true });

    // Upload 9.25MB via callWithPieces (raw: true)
    const upRes = await client.callWithPieces(
      'uploadPieces',
      { name: 'big.bin' },
      bigSize,
      (async function* () {
        yield bigBuf.subarray(0, 4 * 1024 * 1024);
        yield bigBuf.subarray(4 * 1024 * 1024);
      })(),
      { raw: true }
    );
    assert.deepEqual(upRes, { size: bigSize, sha256: bigSha });

    // Early rejection stops upload generator cleanly
    let iteratorClosed = false;
    await assert.rejects(
      () => client.callWithPieces(
        'uploadPieces',
        { name: 'x.bin', rejectEarly: true },
        bigSize,
        (async function* () {
          try {
            for (let i = 0; i < 20; i++) {
              await new Promise((r) => setTimeout(r, 15));
              yield Buffer.alloc(1024 * 1024, i);
            }
          } finally {
            iteratorClosed = true;
          }
        })()
      ),
      (e) => e instanceof lp.LinkRemoteError && e.code === 'unsupported'
    );
    assert.equal(iteratorClosed, true, 'Early error reply must close upload iterator');

    client.close();
    server.close();

    // 5. Real Worker proxy mode (forceWorker: true) bidirectional 9.25MB LinkPieces over QUIC + credit flow control
    const workerPort = 47450 + Math.floor(Math.random() * 250);
    const workerServerTr = tr.createLinkTransport({
      secretKey: GOLDEN.desktopSeed,
      relayMode: 'direct',
      directPort: workerPort,
      discoverable: false,
      pluginRoot: REPO_ROOT,
      forceWorker: true,
    });
    const inProcClientTr = tr.createLinkTransport({
      secretKey: GOLDEN.phoneSeed,
      relayMode: 'direct',
      directPort: workerPort + 1,
      discoverable: false,
      pluginRoot: REPO_ROOT,
    });

    try {
      const sInfo = await workerServerTr.start();
      const cInfo = await inProcClientTr.start();
      assert.equal(sInfo.id, GOLDEN.desktopPubHex);
      assert.equal(cInfo.id, GOLDEN.phonePubHex);

      const srvPeerP = new Promise((resolve, reject) => {
        workerServerTr.onConnection((conn) => {
          lp.LinkPeer.accept(conn, {
            onRequest: async (method, params) => {
              if (method === 'state') return { worker: true };
              if (method === 'download') {
                return lp.LinkPieces.fromBuffer(bigBuf, { raw: true });
              }
              if (method === 'uploadPieces') {
                const pieces = lp.LinkPeer.piecesOf(params);
                const h = createHash('sha256');
                let n = 0;
                for await (const c of pieces.bytes) {
                  h.update(c);
                  n += c.length;
                }
                return { size: n, sha256: h.digest('hex') };
              }
              return null;
            },
          }).then(resolve, reject);
        });
      });

      const cliConn = await inProcClientTr.connect(sInfo.id, { addrs: [`127.0.0.1:${sInfo.port}`] });
      const cliPeer = await lp.LinkPeer.connect(cliConn);
      const [ping, srvPeer] = await Promise.all([cliPeer.call('state', {}), srvPeerP]);
      assert.deepEqual(ping, { worker: true });

      const wDl = await cliPeer.fetch('download', { pieces: true });
      const wDlBuf = await wDl.collect();
      assert.equal(wDlBuf.length, bigSize);
      assert.equal(createHash('sha256').update(wDlBuf).digest('hex'), bigSha);

      const wUp = await cliPeer.callWithPieces('uploadPieces', { name: 'w.bin' }, bigSize, [bigBuf], { raw: true });
      assert.deepEqual(wUp, { size: bigSize, sha256: bigSha });

      cliPeer.close();
      srvPeer.close();
    } finally {
      await inProcClientTr.stop();
      await workerServerTr.stop();
    }
  });
});

// ---------------------------------------------------------------------------
// 6. session-bridge.mjs 验收
// ---------------------------------------------------------------------------
describe('mobile-link session-bridge.mjs', () => {
  it('validates Step->ChatCodec conversion, [next-button:...] suggest extraction, and code-fence preservation', async () => {
    const sb = await import('./session-bridge.mjs');

    // [next-button:...] extraction outside code fences, preserved inside code fences
    const rawReply = [
      'Here is an example:',
      '```md',
      '[next-button:do not extract inside fence]',
      '```',
      'Done implementing.',
      '[next-button:运行测试] [next-button:查看改动]',
    ].join('\n');
    const extracted = sb.extractReplySuggestions(rawReply);
    assert.deepEqual(extracted.suggest, ['运行测试', '查看改动']);
    assert.equal(extracted.text.includes('[next-button:do not extract inside fence]'), true);
    assert.equal(extracted.text.includes('[next-button:运行测试]'), false);

    // Full step conversion including bare toolCalls dedup, streaming thinking, terminal truncation, diff, subagent, plan, notice, live
    const bigOut = 'X'.repeat(70_000);
    const items = sb.stepsToChatItems([
      {
        case: 'userInput',
        value: { text: `Fix bug\n\n${sb.MOBILE_STYLE_REMINDER}` },
        createdAtMs: 1700000001000,
      },
      {
        case: 'plannerResponse',
        status: 'running',
        running: true,
        value: { thinking: 'Analyzing...', thinkingTokens: 120 },
      },
      {
        case: 'plannerResponse',
        value: {
          thinking: 'Done thinking',
          thinkingTokens: 88,
          thinkingSeconds: 4,
          response: 'Patch ready.\n[next-button:继续验收]',
          toolCalls: [{ name: 'run_command', commandLine: 'npm test' }], // bare stub, should dedup since concrete runCommand exists
        },
        createdAtMs: 1700000002000,
      },
      {
        case: 'runCommand',
        value: { commandLine: 'npm test', output: bigOut, exitCode: 0, cwd: '/repo' },
      },
      {
        case: 'codeAction',
        value: {
          path: '/repo/src/app.mjs',
          unifiedDiff: '@@ -1,2 +1,2 @@\n-old\n+new\n ctx',
        },
      },
      {
        case: 'invokeSubagent',
        value: {
          subagents: [{ conversationId: 'sub-1', role: 'verifier', typeName: 'qa', stepCount: 3, status: 'succeeded' }],
        },
      },
      {
        case: 'notifyUser',
        value: {
          blockedOnUser: true,
          reviewAbsoluteUris: ['/tmp/implementation_plan.md'],
          message: 'Please approve plan',
        },
      },
      {
        case: 'errorMessage',
        value: { message: 'Transient error' },
      },
    ], {
      live: true,
      liveStatus: { label: 'Streaming…', startedAt: 1700000005000, tokens: 50 },
    });

    assert.equal(items[0].t, 'user');
    assert.equal(items[0].text, 'Fix bug', 'Must strip injected <system-reminder> from displayed user message');
    assert.equal(items[1].t, 'thinking');
    assert.equal(items[1].tokens, 0, 'Streaming thinking must set tokens=0 so append patch stays intact');
    assert.equal(items[2].t, 'thinking');
    assert.equal(items[2].tokens, 88);
    assert.equal(items[2].seconds, 4);
    assert.equal(items[3].t, 'text');
    assert.equal(items[3].text, 'Patch ready.');
    assert.deepEqual(items[3].suggest, ['继续验收']);
    assert.equal(items[4].t, 'terminal');
    assert.equal(items[4].command, 'npm test');
    assert.ok(items[4].output.startsWith('…\n') && items[4].output.length <= sb.MAX_OUTPUT_CHARS + 4);
    assert.equal(items[5].t, 'diff');
    assert.equal(items[5].fileName, 'app.mjs');
    assert.equal(items[5].directory, '/repo/src');
    assert.equal(items[5].added, 1);
    assert.equal(items[5].removed, 1);
    assert.equal(items[6].t, 'agent');
    assert.equal(items[6].id, 'sub-1');
    assert.equal(items[7].t, 'plan');
    assert.equal(items[7].status, 'awaiting');
    assert.equal(items[8].t, 'notice');
    assert.equal(items[8].kind, 'error');
    assert.equal(items[9].t, 'live');
    assert.equal(items[9].label, 'Streaming…');

    // Real-device regression: empty modifiedResponse="" must NOT swallow non-empty response;
    // zero timestamps (completedAtMs: 0) must be omitted; SessionStart hook systemMessages filtered.
    const realShapeItems = sb.stepsToChatItems([
      {
        case: 'userInput',
        text: 'Reply with ONLY the word PONG',
        createdAtMs: 1797089080197,
        completedAtMs: 0,
      },
      {
        case: 'systemMessage',
        eventType: 'hook_json_SessionStart',
        message: 'The following system message was injected by a SessionStart hook:\n[agy-fast startup snapshot]',
      },
      {
        case: 'plannerResponse',
        thinking: 'Short thought',
        thinkingSeconds: 5.38,
        response: 'PONG',
        modifiedResponse: '',
        text: 'PONG',
        toolCalls: [],
        usage: { inputTokens: 100, outputTokens: 30, thinkingOutputTokens: 25 },
      },
    ]);
    assert.equal(realShapeItems[0].t, 'user');
    assert.equal(realShapeItems[0].finishedAt, undefined, 'completedAtMs: 0 must not emit finishedAt: 0');
    assert.equal(realShapeItems.some((it) => it.t === 'notice' && /SessionStart hook/.test(it.text || '')), false, 'SessionStart hook systemMessage should be filtered');
    const pongText = realShapeItems.find((it) => it.t === 'text');
    assert.ok(pongText, 'Empty modifiedResponse="" must fall back to response="PONG"');
    assert.equal(pongText.text, 'PONG');
    const thoughtItem = realShapeItems.find((it) => it.t === 'thinking');
    assert.equal(thoughtItem?.tokens, 25, 'Thinking tokens should fall back to usage.thinkingOutputTokens');
  });

  it('validates local/SSH/WSL project mapping, draft deferral, idempotency, open/have/earlier, and error code compatibility', async () => {
    const sb = await import('./session-bridge.mjs');
    const lp = await import('./link-peer.mjs');

    let sendCalls = 0;
    let createCalls = 0;
    let answerCalls = [];
    let chooseCalls = [];
    const createdSessions = new Map();

    const mockAdapters = {
      'win-local': {
        mobileListWorkspace: () => ({
          ok: true,
          projects: [{ id: 'p-local', name: 'agy-max', localPath: '/Users/dev/agy-max', branch: 'feat/mobile-link', pinned: true }],
          conversations: [
            { id: 'c-1', title: 'Local Chat', projectId: 'p-local', updatedAtMs: 2000, status: 'idle', model: 'gemini-2.5-pro' },
            ...[...createdSessions.values()],
          ],
          models: [{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', provider: 'google', providerLabel: 'Google' }],
        }),
        mobileReadSession: async (cid) => ({
          ok: true,
          cascadeId: cid,
          steps: [
            { case: 'userInput', value: { text: 'msg-1' } },
            { case: 'plannerResponse', value: { response: 'reply-1' } },
            { case: 'userInput', value: { text: 'msg-2' } },
            { case: 'plannerResponse', value: { response: 'reply-2' } },
          ],
          live: { running: false },
          choices: [{ kind: 'model', selected: 'gemini-2.5-pro', options: [{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }] }],
        }),
        petCreateConversation: async ({ title }) => {
          createCalls++;
          const id = `real-conv-${createCalls}`;
          createdSessions.set(id, { id, title: title || 'Created', projectId: 'p-local', updatedAtMs: 5000, status: 'running' });
          return { ok: true, cascadeId: id };
        },
        mobileSendMessage: async (cid, payload) => {
          sendCalls++;
          return { ok: true, cascadeId: cid, received: payload };
        },
        mobileAnswerInteraction: async (cid, payload) => {
          answerCalls.push({ cid, payload });
          return { ok: true, cascadeId: cid };
        },
        mobileChoose: async (cid, payload) => {
          chooseCalls.push({ cid, payload });
          return { ok: true };
        },
      },
      'win-ssh': {
        mobileListWorkspace: () => ({
          ok: true,
          projects: [{ id: 'p-ssh', name: 'gpu-train', localPath: '/srv/gpu-train', branch: 'main' }],
          conversations: [{ id: 'c-ssh-1', title: 'Train Run', projectId: 'p-ssh', updatedAtMs: 3000, status: 'running' }],
        }),
      },
      'win-wsl': {
        mobileListWorkspace: () => ({
          ok: true,
          projects: [{ id: 'p-wsl', name: 'wsl-app', localPath: '/home/dev/wsl-app' }],
          conversations: [{ id: 'c-wsl-1', title: 'WSL Chat', projectId: 'p-wsl', updatedAtMs: 1500, status: 'needsInput' }],
        }),
      },
    };

    const evalIn = async (targetId, expr) => {
      const adapter = mockAdapters[targetId];
      assert.ok(adapter, `Unexpected targetId ${targetId}`);
      const fn = new Function('globalThis', `return (${expr});`);
      return await fn({ __agyNativeAdapter: adapter });
    };

    const bridge = sb.createSessionBridge({
      ctx: {
        hubWindows: {
          list: () => [
            { targetId: 'win-local', open: true, connected: true },
            { targetId: 'win-ssh', sshHost: 'gpu-box', sshKind: 'ssh', open: true, connected: true },
            { targetId: 'win-wsl', sshHost: 'Ubuntu', sshKind: 'wsl', open: true, connected: true },
          ],
          evalIn,
        },
      },
      statePollMs: 0,
      sessionPollMs: 5000,
    });

    const fakePeer = { remote: 'phone-1', emit: async () => {}, onEvent: () => () => {}, onClose: () => () => {} };
    bridge.attachPeer(fakePeer, { acks: true });

    try {
      // 1. State aggregation: local + SSH + WSL project IDs & omitted bots/groups/screen
      const state = await bridge.handleRpc(fakePeer, 'state', {});
      assert.equal('bots' in state, false, 'LinkState must omit bots');
      assert.equal('groups' in state, false, 'LinkState must omit groups');
      assert.equal('screen' in state, false, 'LinkState must omit screen');

      const projById = new Map(state.projects.map((p) => [p.id, p]));
      assert.ok(projById.has('/Users/dev/agy-max'), 'Local project id must be absolute path');
      assert.equal(projById.get('/Users/dev/agy-max').path, '/Users/dev/agy-max');
      assert.ok(projById.has('ssh://gpu-box/srv/gpu-train'), 'SSH project id must be ssh://<host><path>');
      assert.equal(projById.get('ssh://gpu-box/srv/gpu-train').path, '/srv/gpu-train');
      assert.ok(projById.has('ssh://wsl+Ubuntu/home/dev/wsl-app'), 'WSL project id must be ssh://wsl+<distro><path>');
      assert.equal(projById.get('ssh://wsl+Ubuntu/home/dev/wsl-app').path, '/home/dev/wsl-app');

      // 2. Open with window + earlier + have resume
      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-1', window: 2 });
      assert.equal(opened.count, 2);
      assert.equal(opened.items.length, 2);
      assert.equal(opened.earlier, true);
      const older = await bridge.handleRpc(fakePeer, 'earlier', { session: 'c-1', count: 10 });
      assert.equal(older.items.length, 2);
      assert.equal(older.earlier, false);

      const haveDigests = [lp.linkDigest(opened.items[0]), lp.linkDigest(opened.items[1])];
      const resumed = await bridge.handleRpc(fakePeer, 'open', { session: 'c-1', window: 2, have: haveDigests });
      assert.equal(resumed.start, 2, 'have resume should skip matching items');
      assert.deepEqual(resumed.items, []);
      await bridge.handleRpc(fakePeer, 'close', { session: 'c-1' });

      // 3. Draft deferral: does not create or pollute session list until first send
      const { session: draftId } = await bridge.handleRpc(fakePeer, 'draft', { project: '/Users/dev/agy-max' });
      assert.equal(createCalls, 0);
      const stateBeforeSend = await bridge.handleRpc(fakePeer, 'state', {});
      assert.equal(stateBeforeSend.sessions.some((s) => s.id === draftId), false, 'Draft must not appear in state before send');

      await bridge.handleRpc(fakePeer, 'choose', { session: draftId, kind: 'permission', option: 'AUTO' });
      // Send twice with identical id -> idempotent deduplication (only 1 create + 1 send)
      const [s1, s2] = await Promise.all([
        bridge.handleRpc(fakePeer, 'send', { session: draftId, text: 'Hello from phone', id: 'dedup-42' }),
        bridge.handleRpc(fakePeer, 'send', { session: draftId, text: 'Hello from phone', id: 'dedup-42' }),
      ]);
      assert.deepEqual(s1, { session: draftId });
      assert.deepEqual(s2, { session: draftId });
      assert.equal(createCalls, 1);
      assert.equal(sendCalls, 1);
      assert.deepEqual(chooseCalls, [{ cid: 'real-conv-1', payload: { kind: 'permission', option: 'AUTO' } }]);

      // 4. Answer approval with allowOnce (BaoCode InteractionCodec enum)
      await bridge.handleRpc(fakePeer, 'answer', {
        session: 'c-1',
        request: 'traj:5',
        answer: { t: 'approval', decision: 'allowOnce' },
      });
      assert.equal(answerCalls.length, 1);
      assert.equal(answerCalls[0].payload.answer.decision, 'allowOnce');

      // 5. Compatibility: setMe -> null; bot/group/screen -> unsupported; unimplemented -> unknown
      assert.equal(await bridge.handleRpc(fakePeer, 'setMe', { name: 'User' }), null);
      for (const m of ['saveBot', 'deleteBot', 'openGroup', 'screenStatus', 'screenStream']) {
        await assert.rejects(() => bridge.handleRpc(fakePeer, m, {}), (e) => e instanceof lp.LinkRemoteError && e.code === 'unsupported');
      }
      for (const m of ['nonExistentPhase3Method', 'notARealRpc']) {
        await assert.rejects(() => bridge.handleRpc(fakePeer, m, {}), (e) => e instanceof lp.LinkRemoteError && e.code === 'unknown');
      }
    } finally {
      bridge.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// 6b. Phase 2 file-bridge.mjs 验收（文件浏览/Diff/图片stamp/大文件分块/安全拦截/SSH）
// ---------------------------------------------------------------------------
describe('mobile-link Phase 2 file-bridge.mjs', () => {
  it('enforces module hygiene (no ../ imports, no U+00B7) and validates local files, folder, git diff read, image stamp, download/upload', async () => {
    const fbSource = readFileSync(join(PKG_DIR, 'file-bridge.mjs'), 'utf8');
    assert.equal(fbSource.includes('\u00b7'), false, 'file-bridge.mjs must not contain U+00B7 middle dot');
    assert.doesNotMatch(fbSource, /from\s+['"]\.\.\//, 'file-bridge.mjs must not use parent relative ../ imports');

    const fb = await import('./file-bridge.mjs');
    const lp = await import('./link-peer.mjs');
    const sandbox = mkdtempSync(join(tmpdir(), 'ml-file-bridge-'));
    const fakeHome = join(sandbox, 'home');
    const projDir = join(sandbox, 'project');
    const outsideDir = join(sandbox, 'outside');
    // Use realistic production dataDir under <home>/.gemini/antigravity/plugin_data/agy-max
    const prodLikeDataDir = join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'agy-max');

    mkdirSync(join(projDir, 'src'), { recursive: true });
    mkdirSync(join(projDir, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(projDir, '.ssh'), { recursive: true });
    mkdirSync(join(projDir, '.aws'), { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    mkdirSync(prodLikeDataDir, { recursive: true });

    try {
      // Seed sensitive plugin_data file that must remain blocked
      writeFileSync(join(prodLikeDataDir, 'mobile-link.json'), '{"secret":"do-not-leak"}', 'utf8');
      writeFileSync(join(outsideDir, 'outside-secret.txt'), 'top secret outside project', 'utf8');

      // Seed project files + git repo
      writeFileSync(join(projDir, '.gitignore'), 'ignored.log\n', 'utf8');
      writeFileSync(join(projDir, 'README.md'), '# Original README\nline2\n', 'utf8');
      writeFileSync(join(projDir, 'src', 'app.js'), 'export const v = 1;\n', 'utf8');
      writeFileSync(join(projDir, 'node_modules', 'pkg', 'index.js'), 'module.exports = {};\n', 'utf8');
      writeFileSync(join(projDir, 'ignored.log'), 'build ok\n', 'utf8');

      execFileSync('git', ['init'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'verify@example.com'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Verifier'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['add', '.gitignore', 'README.md', 'src/app.js'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: projDir, stdio: 'ignore' });

      // Modify tracked file + add untracked file
      writeFileSync(join(projDir, 'README.md'), '# Modified README\nline2\nline3\n', 'utf8');
      writeFileSync(join(projDir, 'src', 'new-file.js'), 'export const fresh = true;\n', 'utf8');

      // Binary, oversized, image, sensitive files, and symlink escape
      const tinyPng = Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082',
        'hex'
      );
      writeFileSync(join(projDir, 'logo.png'), tinyPng);
      writeFileSync(join(projDir, 'nul-file.dat'), Buffer.from([0x61, 0x62, 0x00, 0x63]));
      writeFileSync(join(projDir, 'too-big.txt'), 'x'.repeat(lp.LINK_LIMITS.file + 32), 'utf8');
      writeFileSync(join(projDir, 'huge-image.png'), Buffer.alloc(lp.LINK_LIMITS.image + 16, 0x42));
      writeFileSync(join(projDir, '.env'), 'API_KEY=secret\n', 'utf8');
      writeFileSync(join(projDir, '.env.local'), 'DB_PASS=secret\n', 'utf8');
      writeFileSync(join(projDir, 'id_rsa'), 'PRIVATE KEY', 'utf8');
      writeFileSync(join(projDir, 'server.pem'), 'PEM KEY', 'utf8');
      writeFileSync(join(projDir, 'tls.key'), 'TLS KEY', 'utf8');
      writeFileSync(join(projDir, '.netrc'), 'machine example login a password b', 'utf8');
      writeFileSync(join(projDir, 'thought-profiles.json'), '{}', 'utf8');
      writeFileSync(join(projDir, '.ssh', 'config'), 'Host foo', 'utf8');
      writeFileSync(join(projDir, '.aws', 'credentials'), 'aws_secret', 'utf8');
      symlinkSync(join(outsideDir, 'outside-secret.txt'), join(projDir, 'escape-link.txt'));

      const route = { projectId: projDir, path: projDir, sshHost: '' };
      const bridge = fb.createFileBridge({
        dataDir: prodLikeDataDir,
        homeDir: fakeHome,
        getProjectRoute: async (id) => {
          if (id === projDir) return route;
          throw new lp.LinkRemoteError(lp.LINK_ERRORS.notFound, `No project ${id}`);
        },
        getProjectChanges: () => [],
      });

      // 1. files(): excludes .git, node_modules, sensitive files, and symlink escape; includes git changes
      const listed = await bridge.files({ project: projDir });
      assert.equal(listed.paths.includes('README.md'), true);
      assert.equal(listed.paths.includes('src/app.js'), true);
      assert.equal(listed.paths.includes('src/new-file.js'), true);
      assert.equal(listed.paths.some((p) => p.startsWith('node_modules/') || p.startsWith('.git/')), false);
      assert.equal(listed.paths.includes('escape-link.txt'), false, 'Symlink escaping project root must be excluded');
      for (const secret of ['.env', '.env.local', 'id_rsa', 'server.pem', 'tls.key', '.netrc', 'thought-profiles.json', '.ssh/config', '.aws/credentials']) {
        assert.equal(listed.paths.includes(secret), false, `Sensitive file ${secret} must be hidden from files()`);
        assert.equal(secret in listed.changes, false, `Sensitive file ${secret} must be hidden from changes`);
      }
      assert.equal(listed.changes['README.md'], 'modified');
      assert.equal(listed.changes['src/new-file.js'], 'added');

      // 2. folder(): includes gitignored file, excludes sensitive/symlink-escape, supports subfolders
      const rootFolder = await bridge.folder({ project: projDir, path: '' });
      assert.equal(rootFolder.folders.includes('src'), true);
      assert.equal(rootFolder.files.includes('ignored.log'), true, 'folder() must include non-sensitive gitignored files');
      assert.equal(rootFolder.files.includes('.env'), false);
      assert.equal(rootFolder.files.includes('escape-link.txt'), false);
      const srcFolder = await bridge.folder({ project: projDir, path: 'src' });
      assert.deepEqual(srcFolder.files, ['app.js', 'new-file.js']);

      // 3. read(): unchanged file, git modified file with original, untracked added file with original:'', binary, tooLarge
      const unchanged = await bridge.read({ project: projDir, path: 'src/app.js' });
      assert.equal(unchanged.text, 'export const v = 1;\n');
      assert.equal('original' in unchanged, false);

      const modified = await bridge.read({ project: projDir, path: 'README.md' });
      assert.equal(modified.text, '# Modified README\nline2\nline3\n');
      assert.equal(modified.original, '# Original README\nline2\n');

      const added = await bridge.read({ project: projDir, path: 'src/new-file.js' });
      assert.equal(added.text, 'export const fresh = true;\n');
      assert.equal(added.original, '');

      assert.deepEqual(await bridge.read({ project: projDir, path: 'nul-file.dat' }), { binary: true });
      assert.deepEqual(await bridge.read({ project: projDir, path: 'logo.png' }), { binary: true });
      const bigRead = await bridge.read({ project: projDir, path: 'too-big.txt' });
      assert.equal(bigRead.tooLarge, true);
      assert.equal(bigRead.size, lp.LINK_LIMITS.file + 32);

      // 4. image(): mime + data + stamp cache hit + non-image bad + >8MB tooLarge
      const img1 = await bridge.image({ project: projDir, path: 'logo.png' });
      assert.equal(img1.type, 'image/png');
      assert.deepEqual(Buffer.from(img1.data, 'base64'), tinyPng);
      assert.ok(typeof img1.stamp === 'string' && img1.stamp.startsWith('stat:'));

      const imgCached = await bridge.image({ project: projDir, path: 'logo.png', stamp: img1.stamp });
      assert.deepEqual(imgCached, { unchanged: true, stamp: img1.stamp });

      const shaStamp = `sha256:${createHash('sha256').update(tinyPng).digest('hex')}`;
      const imgShaCached = await bridge.image({ project: projDir, path: 'logo.png', stamp: shaStamp });
      assert.equal(imgShaCached.unchanged, true);

      await assert.rejects(
        () => bridge.image({ project: projDir, path: 'README.md' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad'
      );
      const hugeImg = await bridge.image({ project: projDir, path: 'huge-image.png' });
      assert.equal(hugeImg.tooLarge, true);
      assert.equal(hugeImg.size, lp.LINK_LIMITS.image + 16);

      // 5. icon(): notFound
      await assert.rejects(
        () => bridge.icon({ id: 'missing' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'notFound'
      );

      // 6. download(): small base64, >8MB tooLarge without pieces, >8MB streaming LinkPieces with raw flag
      const smallDl = await bridge.download({ project: projDir, path: 'logo.png', pieces: false });
      assert.deepEqual(Buffer.from(smallDl.data, 'base64'), tinyPng);

      const bigDlNoPieces = await bridge.download({ project: projDir, path: 'huge-image.png', pieces: false });
      assert.equal(bigDlNoPieces.tooLarge, true);

      const bigBlobPath = join(projDir, 'big-9mb.bin');
      const bigBlob = Buffer.alloc(9 * 1024 * 1024 + 12345);
      for (let i = 0; i < bigBlob.length; i += 4096) bigBlob.writeUInt32BE(i, i);
      writeFileSync(bigBlobPath, bigBlob);
      const dlPieces = await bridge.download({ project: projDir, path: 'big-9mb.bin', pieces: true });
      assert.equal(dlPieces instanceof lp.LinkPieces, true);
      assert.equal(dlPieces.size, bigBlob.length);
      assert.equal(dlPieces.raw, false, '.bin is not precompressed');
      const dlChunks = [];
      for await (const c of dlPieces.bytes) dlChunks.push(c);
      assert.equal(Buffer.concat(dlChunks).equals(bigBlob), true);

      const pngPieces = await bridge.download({ project: projDir, path: 'logo.png', pieces: true });
      assert.equal(pngPieces.raw, true, '.png should use raw:true frames to skip re-deflate');
      for await (const _ of pngPieces.bytes) { /* drain stream */ }

      // 7. upload() + uploadPieces() + production plugin_data/agy-max/mobile-uploads readback regression!
      assert.equal(fb.sanitizeUploadName('../../evil:name?.png'), 'evil_name_.png');
      assert.equal(fb.sanitizeUploadName('..'), 'file');

      await assert.rejects(
        () => bridge.upload({ project: projDir, name: 'bad.txt', data: 'not*base64!' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad'
      );
      const tooBigUp = await bridge.upload({
        project: projDir,
        name: 'too-big.bin',
        data: Buffer.alloc(lp.LINK_LIMITS.upload + 8, 1).toString('base64'),
      });
      assert.equal(tooBigUp.tooLarge, true);

      const uploadedImg = await bridge.upload({
        project: projDir,
        name: 'phone-shot.png',
        data: tinyPng.toString('base64'),
      });
      assert.ok(uploadedImg.path.startsWith(join(prodLikeDataDir, 'mobile-uploads')));
      assert.equal(readFileSync(uploadedImg.path).equals(tinyPng), true);

      // CRITICAL regression: readback of uploaded image inside ~/.gemini/antigravity/plugin_data/agy-max/mobile-uploads
      // must succeed, while sibling plugin_data/agy-max/mobile-link.json and sensitive names inside uploads remain denied!
      const uploadedReadback = await bridge.image({ project: projDir, path: uploadedImg.path });
      assert.equal(uploadedReadback.type, 'image/png');
      assert.deepEqual(Buffer.from(uploadedReadback.data, 'base64'), tinyPng);

      const uploadedEnv = await bridge.upload({
        project: projDir,
        name: '.env',
        data: Buffer.from('SECRET=1').toString('base64'),
      });
      await assert.rejects(
        () => bridge.read({ project: projDir, path: uploadedEnv.path }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad',
        'Sensitive filename .env even inside mobile-uploads must stay blocked'
      );

      await assert.rejects(
        () => bridge.read({ project: projDir, path: join(prodLikeDataDir, 'mobile-link.json') }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad',
        'Sibling plugin_data/agy-max/mobile-link.json must stay strictly blocked'
      );

      // 8. uploadPieces() >8MB streaming over real LinkPeer pair
      const tr = await import('./transport.mjs');
      const [connA, connB] = tr.createMemoryConnectionPair();
      const desktopPeerPromise = lp.LinkPeer.accept(connA, {
        onRequest: (method, params) => {
          if (method === 'uploadPieces') return bridge.uploadPieces(params);
          if (method === 'download') return bridge.download(params);
          throw new lp.LinkRemoteError('unknown', method);
        },
      });
      const phonePeer = await lp.LinkPeer.connect(connB);
      const desktopPeer = await desktopPeerPromise;
      try {
        const upRes = await phonePeer.callWithPieces(
          'uploadPieces',
          { project: projDir, name: 'video-9mb.bin' },
          bigBlob.length,
          [bigBlob],
          { raw: true }
        );
        assert.ok(upRes.path.endsWith('video-9mb.bin'));
        assert.equal(readFileSync(upRes.path).equals(bigBlob), true, 'uploadPieces must write exact >8MB payload');

        const fetched = await phonePeer.fetch('download', { project: projDir, path: 'big-9mb.bin', pieces: true });
        const got = [];
        for await (const c of fetched.bytes) got.push(c);
        assert.equal(Buffer.concat(got).equals(bigBlob), true, 'download pieces over LinkPeer.fetch must match byte-for-byte');
      } finally {
        desktopPeer.close();
        phonePeer.close();
      }

      // 9. Security attack matrix: traversal, %2e%2e, NUL, UNC, outside abs, symlink escape, sensitive files
      const attackPaths = [
        '../outside/outside-secret.txt',
        '%2e%2e/outside/outside-secret.txt',
        join(outsideDir, 'outside-secret.txt'),
        'README.md\0.txt',
        '\\\\evil-server\\share\\file.txt',
        '//evil-server/share/file.txt',
        'file://evil-host/etc/passwd',
        'escape-link.txt',
        '.env',
        '.env.local',
        'id_rsa',
        'server.pem',
        'tls.key',
        '.netrc',
        'thought-profiles.json',
        '.ssh/config',
        '.aws/credentials',
      ];
      for (const badPath of attackPaths) {
        await assert.rejects(
          () => bridge.read({ project: projDir, path: badPath }),
          (e) => e instanceof lp.LinkRemoteError && e.code === 'bad',
          `read() must reject attack path with bad: ${badPath}`
        );
        await assert.rejects(
          () => bridge.download({ project: projDir, path: badPath, pieces: false }),
          (e) => e instanceof lp.LinkRemoteError && e.code === 'bad',
          `download() must reject attack path with bad: ${badPath}`
        );
      }

      bridge.dispose();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('routes SSH remote projects through ctx.remote.workspace/download and rejects remote uploads & traversal', async () => {
    const fb = await import('./file-bridge.mjs');
    const lp = await import('./link-peer.mjs');
    const sandbox = mkdtempSync(join(tmpdir(), 'ml-ssh-fb-'));

    try {
      const mountCalls = [];
      const tinyPng = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
      const sshRoute = { projectId: 'ssh://gpu-box/srv/app', path: '/srv/app', sshHost: 'gpu-box' };

      const bridge = fb.createFileBridge({
        dataDir: sandbox,
        ctx: {
          remote: {
            workspace: async (host, op, args) => {
              assert.equal(host, 'gpu-box');
              if (op === 'mount') {
                mountCalls.push(args);
                return { ok: true };
              }
              if (op === 'listDir') {
                if (args.relPath === '') {
                  return {
                    entries: [
                      { name: 'src', relPath: 'src', isDirectory: true },
                      { name: 'node_modules', relPath: 'node_modules', isDirectory: true },
                      { name: 'main.py', relPath: 'main.py', isDirectory: false },
                      { name: '.env', relPath: '.env', isDirectory: false },
                    ],
                  };
                }
                if (args.relPath === 'src') {
                  return { entries: [{ name: 'train.py', relPath: 'src/train.py', isDirectory: false }] };
                }
                return { entries: [] };
              }
              if (op === 'readFile') {
                if (args.fileUri === '/srv/app/main.py') {
                  return { kind: 'text', size: 12, content: 'print("hi")\n', truncated: false };
                }
                if (args.fileUri === '/srv/app/plot.png') {
                  return { kind: 'image', size: tinyPng.length, dataUrl: `data:image/png;base64,${tinyPng.toString('base64')}` };
                }
                throw new Error('ENOENT: no such file');
              }
              throw new Error(`Unexpected op ${op}`);
            },
            download: async (host, remotePath, { destDir }) => {
              assert.equal(host, 'gpu-box');
              assert.equal(remotePath, '/srv/app/weights.bin');
              const outFile = join(destDir, 'weights.bin');
              writeFileSync(outFile, Buffer.from('REMOTE-WEIGHTS-DATA'));
              return { path: outFile };
            },
          },
        },
        getProjectRoute: async (id) => {
          if (id === sshRoute.projectId) return sshRoute;
          throw new lp.LinkRemoteError(lp.LINK_ERRORS.notFound, 'No project');
        },
        getProjectChanges: () => [{ path: '/srv/app/main.py', kind: 'modified', original: 'print("old")\n' }],
      });

      const listed = await bridge.files({ project: sshRoute.projectId });
      assert.deepEqual(listed.paths, ['main.py', 'src/train.py']);
      assert.equal(listed.changes['main.py'], 'modified');
      assert.equal(mountCalls.length, 1);

      const dir = await bridge.folder({ project: sshRoute.projectId, path: '' });
      assert.deepEqual(dir.folders, ['node_modules', 'src']);
      assert.deepEqual(dir.files, ['main.py']);

      const readRes = await bridge.read({ project: sshRoute.projectId, path: 'main.py' });
      assert.equal(readRes.text, 'print("hi")\n');
      assert.equal(readRes.original, 'print("old")\n');

      const imgRes = await bridge.image({ project: sshRoute.projectId, path: 'plot.png' });
      assert.equal(imgRes.type, 'image/png');
      assert.ok(imgRes.stamp.startsWith('sha256:'));
      const imgHit = await bridge.image({ project: sshRoute.projectId, path: 'plot.png', stamp: imgRes.stamp });
      assert.deepEqual(imgHit, { unchanged: true, stamp: imgRes.stamp });

      const dlPieces = await bridge.download({ project: sshRoute.projectId, path: 'weights.bin', pieces: true });
      const dlBufs = [];
      for await (const c of dlPieces.bytes) dlBufs.push(c);
      assert.equal(Buffer.concat(dlBufs).toString('utf8'), 'REMOTE-WEIGHTS-DATA');

      await assert.rejects(
        () => bridge.upload({ project: sshRoute.projectId, name: 'a.txt', data: 'YQ==' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'unsupported'
      );
      await assert.rejects(
        () => bridge.uploadPieces({ project: sshRoute.projectId, name: 'a.txt', ...Object.defineProperty({}, 'noop', { value: 1 }) }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad'
      );
      await assert.rejects(
        () => bridge.read({ project: sshRoute.projectId, path: '../etc/passwd' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad'
      );
      await assert.rejects(
        () => bridge.read({ project: sshRoute.projectId, path: '.env' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad'
      );

      bridge.dispose();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 6c. Phase 2 session-bridge.mjs 验收（上下文 6 段/配额/队列操控/rewindPlan/edit）
// ---------------------------------------------------------------------------
describe('mobile-link Phase 2 session-bridge.mjs enhancements', () => {
  it('maps 8-category context tokenGroups into standard segments, preserves toolResult, and normalizes Antigravity quota', async () => {
    const sb = await import('./session-bridge.mjs');

    // 1. Context 6-segment aggregation + compactAt + toolResult regression
    const ctx = sb.normalizeContextUsage({
      window: 200000,
      used: 55000,
      compactAt: 160000,
      tokenGroups: [
        { name: 'System prompt', numTokens: 4000 },
        { name: 'Memory files', numTokens: 1500 },
        { name: 'Rules', numTokens: 500 },
        { name: 'Skills', numTokens: 1200 },
        { name: 'Slash commands', numTokens: 300 },
        { name: 'System tools', numTokens: 2500 },
        { name: 'Custom agents', numTokens: 500 },
        { name: 'MCP tools', numTokens: 1800 },
        { name: 'MCP server instructions', numTokens: 200 },
        { name: 'Messages', numTokens: 40000 },
        { name: 'toolResult', numTokens: 2500 },
      ],
    });
    assert.equal(ctx.window, 200000);
    assert.equal(ctx.used, 55000);
    assert.equal(ctx.compactAt, 160000);
    const byPart = Object.fromEntries(ctx.parts.map((p) => [p.part, p.tokens]));
    assert.equal(byPart.system, 4000);
    assert.equal(byPart.memory, 2000);
    assert.equal(byPart.skills, 1500);
    assert.equal(byPart.tools, 3000, 'tools must aggregate system tools + custom agents without swallowing toolResult');
    assert.equal(byPart.mcp, 2000);
    assert.equal(byPart.messages, 40000);
    assert.equal(byPart.toolResult, 2500, 'toolResult must not be swallowed by tools branch');

    // 2. Quota normalization: model-group matching, expired reset -> 100%, exhausted back/until
    const now = 1_780_000_000_000;
    const rawQuota = {
      ok: true,
      fetchedAtMs: now - 5000,
      account: { email: 'dev@example.com', subscription: { label: 'Ultra' } },
      groups: [
        {
          id: 'claude',
          displayName: 'Claude Models',
          models: ['claude-sonnet-4-5', 'claude-opus-4-6'],
          buckets: [
            { window: '5h', remainingFraction: 0.72, resetsAt: now + 3600_000 },
            { window: 'weekly', remainingFraction: 0.0, resetsAt: now + 86400_000 },
          ],
        },
        {
          id: 'gemini',
          displayName: 'Gemini Models',
          models: ['gemini-2.5-pro'],
          buckets: [
            { window: '5h', remainingFraction: 0.1, resetsAt: now - 1000 },
          ],
        },
      ],
    };

    const claudeQuota = sb.normalizeQuota(rawQuota, { modelId: 'claude-sonnet-4-5', now });
    assert.equal(claudeQuota.provider, 'Antigravity');
    assert.equal(claudeQuota.back, now + 86400_000);
    assert.equal(claudeQuota.accounts.length, 1);
    assert.equal(claudeQuota.accounts[0].name, 'dev@example.com');
    assert.equal(claudeQuota.accounts[0].plan, 'Ultra');
    assert.equal(claudeQuota.accounts[0].current, true);
    assert.equal(claudeQuota.accounts[0].until, now + 86400_000);
    assert.equal(claudeQuota.accounts[0].windows.length, 2);
    assert.equal(claudeQuota.accounts[0].windows[0].minutes, 300);
    assert.equal(claudeQuota.accounts[0].windows[0].left, 72);
    assert.equal(claudeQuota.accounts[0].windows[1].minutes, 10080);
    assert.equal(claudeQuota.accounts[0].windows[1].left, 0);

    const geminiQuota = sb.normalizeQuota(rawQuota, { modelId: 'gemini-2.5-pro', now });
    assert.equal('back' in geminiQuota, false);
    assert.equal(geminiQuota.accounts[0].windows.length, 1);
    assert.equal(geminiQuota.accounts[0].windows[0].left, 100, 'Expired reset window must report 100% left');

    // 3. Queued normalization strips phone style reminder
    const queued = sb.normalizeQueuedMessages([
      {
        id: 'q-1',
        text: `Follow up\n\n${sb.MOBILE_STYLE_REMINDER}`,
        sentAt: now,
      },
    ]);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].id, 'q-1');
    assert.equal(queued[0].item.t, 'user');
    assert.equal(queued[0].item.queued, true);
    assert.equal(queued[0].item.text, 'Follow up');
    assert.equal(queued[0].item.at, now);
  });

  it('handles quota force refresh, queue RPCs, and windowed rewindPlan/edit stepIndex mapping without polluting linkDigest', async () => {
    const sb = await import('./session-bridge.mjs');
    const lp = await import('./link-peer.mjs');

    let quotaForceCalls = 0;
    const queueOps = [];
    const rewindCalls = [];
    const editCalls = [];

    const mockAdapter = {
      mobileListWorkspace: () => ({
        ok: true,
        projects: [{ id: 'p-1', name: 'agy-max', localPath: '/Users/dev/agy-max' }],
        conversations: [{ id: 'c-p2', title: 'Phase 2 Chat', projectId: 'p-1', updatedAtMs: 5000, status: 'idle', modelId: 'claude-sonnet-4-5' }],
      }),
      mobileGetQuota: async ({ force }) => {
        if (force) quotaForceCalls++;
        return {
          ok: true,
          fetchedAtMs: Date.now(),
          account: { email: 'tester@example.com', plan: 'Pro' },
          groups: [{
            id: 'claude',
            displayName: 'Claude Models',
            models: ['claude-sonnet-4-5'],
            buckets: [{ window: '5h', left: force ? 88 : 65, resets: Date.now() + 3600_000 }],
          }],
        };
      },
      mobileReadSession: () => ({
        ok: true,
        steps: [
          { stepIndex: 0, case: 'userInput', value: { text: 'turn 1' } },
          { stepIndex: 1, case: 'plannerResponse', value: { response: 'ans 1' } },
          { stepIndex: 2, case: 'systemMessage', value: { eventType: 'hook_json_SessionStart', text: 'SessionStart hook' } },
          { stepIndex: 3, case: 'userInput', value: { text: 'turn 2' } },
          { stepIndex: 4, case: 'plannerResponse', value: { response: 'ans 2' } },
          { stepIndex: 7, case: 'userInput', value: { text: 'turn 3' } },
          { stepIndex: 8, case: 'plannerResponse', value: { response: 'ans 3' } },
        ],
        live: { running: false },
        choices: [{ kind: 'model', selected: 'claude-sonnet-4-5', options: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }] }],
        context: { window: 200000, used: 12000, tokenGroups: [{ name: 'System prompt', numTokens: 2000 }, { name: 'Messages', numTokens: 10000 }] },
        queued: [{ id: 'q-1', text: 'Queued next' }, { id: 'q-2', text: 'Queued later' }],
      }),
      mobileManageQueue: async (cid, action, payload) => {
        queueOps.push({ cid, action, payload });
        if (action === 'cancelQueued' && payload.id === 'missing') {
          return { ok: false, notFound: true, cancelled: false };
        }
        return { ok: true, cancelled: action === 'cancelQueued' };
      },
      mobileRewindPlan: async (cid, stepIndex) => {
        rewindCalls.push({ cid, stepIndex });
        return {
          ok: true,
          setting: 'ask',
          files: [
            { path: '/Users/dev/agy-max/src/index.js', outcome: 'restore' },
            { path: 'README.md', outcome: 'conflict' },
          ],
        };
      },
      mobileEditMessage: async (cid, payload) => {
        editCalls.push({ cid, payload });
        return { ok: true };
      },
    };

    const evalIn = async (_targetId, expr) => {
      const fn = new Function('globalThis', `return (${expr});`);
      return await fn({ __agyNativeAdapter: mockAdapter });
    };

    const emittedEvents = [];
    const fakePeer = {
      remote: 'phone-p2',
      emit: async (ev, data) => { emittedEvents.push({ ev, data }); },
      onEvent: () => () => {},
      onClose: () => () => {},
    };

    const bridge = sb.createSessionBridge({
      ctx: { hubWindows: { list: () => [{ targetId: 'win-1', open: true, connected: true }], evalIn } },
      statePollMs: 0,
      sessionPollMs: 5000,
    });
    bridge.attachPeer(fakePeer, { acks: false });

    try {
      await bridge.handleRpc(fakePeer, 'state', {});

      // Open with window=2 -> visible items are [user('turn 3'), text('ans 3')], whose original stepIndex are [7, 8]
      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-p2', window: 2 });
      assert.equal(opened.count, 2);
      assert.equal(opened.earlier, true);
      assert.equal(opened.items[0].t, 'user');
      assert.equal(opened.items[0].text, 'turn 3');
      // Verify no private stepIndex field leaks into wire items (which would break linkDigest)
      assert.deepEqual(Object.keys(opened.items[0]).sort(), ['t', 'text']);
      assert.equal(lp.linkDigest(opened.items[0]), refLinkDigest({ t: 'user', text: 'turn 3' }));

      // Context, quota, queued all present on initial open
      assert.equal(opened.context.window, 200000);
      assert.equal(opened.context.parts.length, 2);
      assert.equal(opened.quota.provider, 'Antigravity');
      assert.equal(opened.quota.accounts[0].windows[0].left, 65);
      assert.equal(opened.queued.length, 2);
      assert.equal(opened.queued[0].id, 'q-1');

      // Force refresh quota
      assert.equal(await bridge.handleRpc(fakePeer, 'quota', { session: 'c-p2' }), null);
      assert.equal(quotaForceCalls, 1);

      // Queue management RPCs
      assert.deepEqual(await bridge.handleRpc(fakePeer, 'cancelQueued', { session: 'c-p2', id: 'q-1' }), { cancelled: true });
      assert.deepEqual(await bridge.handleRpc(fakePeer, 'cancelQueued', { session: 'c-p2', id: 'missing' }), { cancelled: false });
      assert.equal(await bridge.handleRpc(fakePeer, 'sendQueuedNow', { session: 'c-p2', id: 'q-2' }), null);
      assert.equal(await bridge.handleRpc(fakePeer, 'moveQueued', { session: 'c-p2', id: 'q-2', index: 0 }), null);
      await assert.rejects(
        () => bridge.handleRpc(fakePeer, 'moveQueued', { session: 'c-p2', id: 'q-2', index: -1 }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'bad'
      );
      assert.equal(queueOps.length, 4);

      // Windowed rewindPlan & edit: phone index 0 maps to follow.from(4) + 0 -> stepIndex 7!
      const plan = await bridge.handleRpc(fakePeer, 'rewindPlan', { session: 'c-p2', index: 0 });
      assert.deepEqual(rewindCalls, [{ cid: 'c-p2', stepIndex: 7 }]);
      assert.deepEqual(plan, {
        files: [
          { name: 'src/index.js', outcome: 'restore' },
          { name: 'README.md', outcome: 'conflict' },
        ],
        setting: 'ask',
      });

      assert.equal(
        await bridge.handleRpc(fakePeer, 'edit', { session: 'c-p2', index: 0, text: 'turn 3 edited', revertFiles: true }),
        null
      );
      assert.equal(editCalls.length, 1);
      assert.equal(editCalls[0].payload.stepIndex, 7);
      assert.equal(editCalls[0].payload.text, 'turn 3 edited');
      assert.equal(editCalls[0].payload.revertFiles, true);

      // Assistant item (phone index 1) cannot be rewound/edited -> notFound
      await assert.rejects(
        () => bridge.handleRpc(fakePeer, 'rewindPlan', { session: 'c-p2', index: 1 }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'notFound'
      );
      await assert.rejects(
        () => bridge.handleRpc(fakePeer, 'edit', { session: 'c-p2', index: 1, text: 'bad' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'notFound'
      );

      // Draft session cannot rewindPlan/edit -> unsupported
      const { session: draftId } = await bridge.handleRpc(fakePeer, 'draft', { project: '/Users/dev/agy-max' });
      await assert.rejects(
        () => bridge.handleRpc(fakePeer, 'rewindPlan', { session: draftId, index: 0 }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'unsupported'
      );
      await assert.rejects(
        () => bridge.handleRpc(fakePeer, 'edit', { session: draftId, index: 0, text: 'x' }),
        (e) => e instanceof lp.LinkRemoteError && e.code === 'unsupported'
      );
    } finally {
      bridge.dispose();
    }
  });

  it('attaches reconnected paired phones without racing acceptPeer so earlier, live polling, and quota refresh pushes work', async () => {
    const svc = await import('./service.mjs');
    const lp = await import('./link-peer.mjs');
    const tr = await import('./transport.mjs');
    const p = await import('./pairing.mjs');

    const sandbox = mkdtempSync(join(tmpdir(), 'ml-reconnect-race-'));
    const phoneId = p.generateIdentity();
    let onIncomingConnection = null;
    let quotaLeft = 55;
    let quotaAt = Date.now() - 120_000;
    const steps = [
      { stepIndex: 0, case: 'userInput', value: { text: 'msg-1' } },
      { stepIndex: 1, case: 'plannerResponse', value: { response: 'rep-1' } },
      { stepIndex: 2, case: 'userInput', value: { text: 'msg-2' } },
      { stepIndex: 3, case: 'plannerResponse', value: { response: 'rep-2' } },
    ];

    const mockAdapter = {
      mobileListWorkspace: () => ({
        ok: true,
        projects: [{ id: 'p-1', name: 'agy-max', localPath: '/Users/dev/agy-max' }],
        conversations: [{ id: 'c-rc', title: 'Reconnect Test', projectId: 'p-1', updatedAtMs: 5000, status: 'idle', modelId: 'gemini-4-neon' }],
      }),
      mobileReadSession: () => ({
        ok: true,
        steps: steps.map((s) => ({ ...s })),
        live: { running: false },
        choices: [{ kind: 'model', selected: 'gemini-4-neon', options: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon' }] }],
      }),
      mobileGetQuota: async ({ force }) => {
        if (force) {
          quotaLeft = 83;
          quotaAt += 120_000;
        }
        return {
          ok: true,
          fetchedAtMs: quotaAt,
          account: { email: 'reconn@example.com', plan: 'Ultra' },
          groups: [{
            id: 'gemini',
            displayName: 'Gemini Models',
            models: ['Gemini 4 Neon'],
            buckets: [{ window: '5h', left: quotaLeft, resets: quotaAt + 3600_000 }],
          }],
        };
      },
    };

    const controller = await svc.createMobileLinkController({
      ctx: {
        dataDir: sandbox,
        hubWindows: {
          list: () => [{ targetId: 'win-1', open: true, connected: true }],
          evalIn: async (_targetId, expr) => {
            const fn = new Function('globalThis', `return (${expr});`);
            return await fn({ __agyNativeAdapter: mockAdapter });
          },
        },
      },
      deps: {
        sessionBridgeOpts: { sessionPollMs: 40, statePollMs: 0 },
        createLinkTransport: () => {
          const info = {
            status: 'online',
            error: '',
            id: 'desktop-test',
            publicKey: 'abc',
            port: 47100,
            boundSockets: [],
            addrs: ['127.0.0.1:47100'],
            lanAddrs: ['127.0.0.1:47100'],
            publicAddrs: [],
            relays: [],
            activeRelays: [],
            homeRelays: [],
            relayMode: 'direct',
            direct: true,
            online: true,
          };
          return {
            start: async () => info,
            stop: async () => {},
            setAdvertState: () => {},
            onConnection: (fn) => { onIncomingConnection = fn; return () => {}; },
            onChange: () => () => {},
            getInfo: () => info,
          };
        },
      },
    });

    try {
      // Step 1: Initial pairing
      const pairState = await controller.beginPairing();
      const offerJson = JSON.parse(Buffer.from(new URL(pairState.pairing.uri).searchParams.get('d'), 'base64url').toString('utf8'));
      assert.ok(onIncomingConnection, 'Expected transport onConnection callback');

      const [s1, c1] = tr.createMemoryConnectionPair();
      s1.remoteKey = phoneId.publicKey;
      const accept1 = Promise.resolve(onIncomingConnection(s1));
      const phone1 = await lp.LinkPeer.connect(c1);
      await phone1.call('hello', { name: 'TestPhone', system: 'Android 15', token: offerJson.t, ack: true });
      await phone1.call('confirm', {});
      await accept1;
      await phone1.close();

      // Step 2: Reconnect as an ALREADY-PAIRED phone (triggers the hello vs entry.peer race!)
      const [s2, c2] = tr.createMemoryConnectionPair();
      s2.remoteKey = phoneId.publicKey;
      void onIncomingConnection(s2);
      const phone2 = await lp.LinkPeer.connect(c2);
      const sessionEvents = [];
      phone2.onEvent((ev) => {
        if (ev.ev === 'session') {
          sessionEvents.push(ev.p);
          if (ev.p?.seq) void phone2.emit('ack', { session: ev.p.session, seq: ev.p.seq });
        }
      });

      try {
        await phone2.call('hello', { name: 'TestPhone', system: 'Android 15', ack: true });
        const opened = await phone2.call('open', { session: 'c-rc', window: 2 });
        assert.equal(opened.count, 2);
        assert.equal(opened.earlier, true);
        assert.equal(opened.quota.accounts[0].windows[0].left, 55);

        // earlier() MUST succeed (fails with notFound if peer wasn't attached!)
        const earlierRes = await phone2.call('earlier', { session: 'c-rc', count: 5 });
        assert.equal(earlierRes.items.length, 2);
        assert.equal(earlierRes.earlier, false);

        // quota force refresh MUST push updated quota over session event
        await phone2.call('quota', { session: 'c-rc' });
        const deadline1 = Date.now() + 2000;
        while (!sessionEvents.some((e) => e.quota?.accounts?.[0]?.windows?.[0]?.left === 83) && Date.now() < deadline1) {
          await new Promise((r) => setTimeout(r, 30));
        }
        assert.equal(
          sessionEvents.some((e) => e.quota?.accounts?.[0]?.windows?.[0]?.left === 83 && e.quota.accounts[0].at === quotaAt),
          true,
          'Reconnected paired phone must receive pushed quota refresh update'
        );

        // Live reply append MUST be pushed by pollOnce
        steps.push({ stepIndex: 4, case: 'plannerResponse', value: { response: 'live pushed reply' } });
        const deadline2 = Date.now() + 2000;
        while (!sessionEvents.some((e) => Array.isArray(e.items) && e.items.some((it) => it.text === 'live pushed reply')) && Date.now() < deadline2) {
          await new Promise((r) => setTimeout(r, 30));
        }
        assert.equal(
          sessionEvents.some((e) => Array.isArray(e.items) && e.items.some((it) => it.text === 'live pushed reply')),
          true,
          'Reconnected paired phone must receive live pollOnce session updates'
        );
      } finally {
        await phone2.close();
      }
    } finally {
      await controller.dispose();
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 7. 插件生命周期验收（optional-pack 安装/启用/停用/卸载 + seed 解压独立加载）
// ---------------------------------------------------------------------------
describe('mobile-link optional-pack plugin lifecycle', () => {
  it('installs from signed v1.5.3 bundle, registers PLUGIN_SETTINGS & controller, and removes dataFiles on uninstall', async () => {
    const { ALL_MODULE_IDS, OPTIONAL_MODULE_IDS, MODULE_BY_ID } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/catalog.mjs')).href);
    const { createHookBus } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/hook-bus.mjs')).href);
    const { createModuleRegistry } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-registry.mjs')).href);
    const { collectModuleBundle } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-bundle.mjs')).href);
    const { createSettingsStore, DEFAULT_SETTINGS, registerPluginSettings, currentDefaults } = await import(pathToFileURL(join(REPO_ROOT, 'lib/settings.mjs')).href);
    const { makeSigner, pluginBundle, release, fakeGithub } = await import(pathToFileURL(join(REPO_ROOT, 'tests/helpers/plugin-fixtures.mjs')).href);
    const pkgVersion = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;

    // 1. Catalog & API 3 manifest verification
    assert.equal(ALL_MODULE_IDS.includes('mobile-link'), true);
    assert.equal(OPTIONAL_MODULE_IDS.includes('mobile-link'), true);
    const meta = MODULE_BY_ID.get('mobile-link');
    assert.equal(meta.defaultInstalled, false);
    assert.equal(meta.category, 'optional-pack');
    assert.deepEqual(meta.settingsKeys, []);

    const manifest = JSON.parse(readFileSync(join(PKG_DIR, 'module.json'), 'utf8'));
    assert.equal(manifest.coreApi, 3);
    assert.deepEqual(manifest.dataFiles, ['mobile-link.json', 'mobile-uploads', 'mobile-downloads-tmp']);

    // Build a signed v1.5.3 plugin release from current packages/mobile-link sources
    const collected = collectModuleBundle(PKG_DIR, pkgVersion, { repoRoot: REPO_ROOT });
    const fileMap = Object.fromEntries(collected.files.map((f) => [f.path, Buffer.from(f.data, 'base64')]));
    const signer = makeSigner();
    const bytes = pluginBundle(signer, 'mobile-link', pkgVersion, fileMap, { coreApi: 3 });
    const rel = release(signer, [{ id: 'mobile-link', version: pkgVersion, bytes, coreApi: 3 }], { coreApi: 3 });
    const gh = fakeGithub({ release: rel });

    // 2. Sandbox lifecycle: install -> register PLUGIN_SETTINGS -> load unpacked service.mjs -> enable -> disable -> unload -> uninstall with purgeData
    const sandboxDir = mkdtempSync(join(tmpdir(), 'mobile-link-plugin-'));
    const homeDir = join(sandboxDir, 'home');
    const dataDir = join(sandboxDir, 'data');
    let unregisterPluginSettings = null;
    try {
      const settingsStore = createSettingsStore(dataDir);
      const registry = createModuleRegistry({
        home: homeDir,
        pluginRoot: REPO_ROOT,
        dataDir,
        settingsStore,
        defaultSettings: DEFAULT_SETTINGS,
        version: pkgVersion,
        pluginsUrl: 'https://github.com/test/agy-max-plugins',
        fetcher: gh.fetcher,
        trustedKeys: signer.keys,
      });

      assert.equal(registry.activeIds().includes('mobile-link'), false, 'Optional plugin must not be active before install');

      await registry.installModule('mobile-link');
      const modDir = registry.moduleDir('mobile-link');
      assert.ok(modDir && modDir.startsWith(dataDir), `Expected unpacked plugin under dataDir, got ${modDir}`);
      assert.equal(existsSync(join(modDir, 'file-bridge.mjs')), true, 'Unpacked bundle must include Phase 2 file-bridge.mjs');
      assert.equal(existsSync(join(modDir, 'extensions-bridge.mjs')), true, 'Unpacked bundle must include Phase 3 extensions-bridge.mjs');
      assert.equal(existsSync(join(modDir, 'iroh-worker.mjs')), true, 'Unpacked bundle must include iroh-worker.mjs');

      // Verify API 3 PLUGIN_SETTINGS dynamically registers into core settings defaults
      const schemaMod = await import(pathToFileURL(join(modDir, 'settings.mjs')).href);
      assert.ok(schemaMod.PLUGIN_SETTINGS?.defaults, 'settings.mjs must export PLUGIN_SETTINGS');
      unregisterPluginSettings = registerPluginSettings(schemaMod.PLUGIN_SETTINGS);
      assert.equal(currentDefaults().mobileLinkDirectPort, 47200);
      assert.equal(currentDefaults().mobileLinkEnabled, false);

      // Load unpacked service.mjs with Cordis scope & DI transport so test runs offline in clean CI
      const svcMod = await import(pathToFileURL(join(modDir, 'service.mjs')).href);
      const bus = createHookBus();
      const scope = bus.scope('mobile-link');
      const port = 47810 + Math.floor(Math.random() * 150);
      await svcMod.registerModule(scope, {
        pluginRoot: REPO_ROOT,
        dataDir,
        settings: settingsStore,
      }, {
        transportFactory: () => ({
          start: async () => ({
            status: 'online', error: '', errorCode: '', id: GOLDEN.desktopPubHex, publicKey: GOLDEN.desktopPubB64Url,
            port, boundSockets: [`0.0.0.0:${port}`], addrs: [`127.0.0.1:${port}`], lanAddrs: [`127.0.0.1:${port}`],
            publicAddrs: [], relays: [], activeRelays: [], homeRelays: [], relayMode: 'direct', direct: true, online: true, lanDiscoverySupported: false,
          }),
          stop: async () => {},
          getInfo: () => ({
            status: 'online', error: '', errorCode: '', id: GOLDEN.desktopPubHex, publicKey: GOLDEN.desktopPubB64Url,
            port, boundSockets: [`0.0.0.0:${port}`], addrs: [`127.0.0.1:${port}`], lanAddrs: [`127.0.0.1:${port}`],
            publicAddrs: [], relays: [], activeRelays: [], homeRelays: [], relayMode: 'direct', direct: true, online: true, lanDiscoverySupported: false,
          }),
          onChange: () => () => {},
          onConnection: () => () => {},
          setPairingActive: () => {},
        }),
      });

      assert.equal(bus.canHandleRpc('mobileLink.getState'), true);
      const offState = (await bus.dispatchRpc('mobileLink.getState', { method: 'mobileLink.getState' })).reply;
      assert.equal(offState.ok, true);
      assert.equal(offState.enabled, false);
      assert.equal(offState.status, 'off');

      await bus.dispatchRpc('mobileLink.setConfig', {
        method: 'mobileLink.setConfig',
        mobileLinkDirectPort: port,
        mobileLinkDiscoverable: false,
      });
      const pairState = (await bus.dispatchRpc('mobileLink.beginPairing', { method: 'mobileLink.beginPairing' })).reply;
      assert.equal(pairState.ok, true);
      assert.equal(pairState.enabled, true);
      assert.equal(pairState.status, 'online');
      assert.ok(pairState.pairing?.uri?.startsWith('baocode://pair?d='), 'Expected valid pairing URI from unpacked plugin');
      assert.equal(existsSync(join(dataDir, 'mobile-link.json')), true, 'mobile-link.json must be persisted in dataDir');

      // Disable & unload cleanly
      const stoppedState = (await bus.dispatchRpc('mobileLink.setConfig', { method: 'mobileLink.setConfig', mobileLinkEnabled: false })).reply;
      assert.equal(stoppedState.status, 'off');
      await bus.unload('mobile-link');
      assert.equal(bus.canHandleRpc('mobileLink.getState'), false);

      // Uninstall with purgeData removes mobile-link.json and unpacked dir
      await registry.uninstallModule('mobile-link', { purgeData: true });
      assert.equal(registry.activeIds().includes('mobile-link'), false);
      assert.equal(existsSync(join(dataDir, 'mobile-link.json')), false, 'Uninstall with purgeData must clean mobile-link.json');
    } finally {
      unregisterPluginSettings?.();
      rmSync(sandboxDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 7. mobile-link.js 纯 JS QR SVG 解码与设置页 UI 验收
// ---------------------------------------------------------------------------
describe('mobile-link mobile-link.js QR SVG & UI', () => {
  function loadMobileLinkUi() {
    const uiPath = join(PKG_DIR, 'mobile-link.js');
    assert.equal(existsSync(uiPath), true, 'mobile-link.js must exist');
    const code = readFileSync(uiPath, 'utf8');
    assert.equal(code.includes('\u00b7'), false, 'mobile-link.js must not contain U+00B7 middle dot');
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|cdn\.|<script\b/i, 'mobile-link.js must not issue external network requests');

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
      URL,
      Uint8Array,
      TextEncoder,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    };
    sandbox.globalThis = sandbox;
    new vm.Script(code, { filename: 'mobile-link.js' }).runInNewContext(sandbox);
    assert.equal(typeof sandbox.__agyCreateMobileLink, 'function', 'Must expose globalThis.__agyCreateMobileLink');
    return sandbox.__agyCreateMobileLink;
  }

  it('generates ISO/IEC 18004 valid QR SVGs and round-trip decodes typical 200-400B baocode://pair URIs', async () => {
    const createMobileLink = loadMobileLinkUi();
    const p = await import('./pairing.mjs');

    const dId = p.identityFromPrivateKey(GOLDEN.desktopSeed);
    const directOffer = p.createPairingOffer({
      name: 'MacBook Pro 测试',
      key: dId.publicKey,
      token: GOLDEN.token16,
      expiresAt: 1790000000 * 1000,
      addrs: ['192.168.1.10:47100', '10.1.1.177:47100', 'home.ddns.example:47100'],
      direct: true,
    });
    const relayOffer = p.createPairingOffer({
      name: 'Studio Workstation',
      key: dId.publicKey,
      token: GOLDEN.token16,
      expiresAt: 1790000000 * 1000,
      relays: ['https://relay-hk1.baocode.dev', 'https://relay-us1.example.com'],
      addrs: ['192.168.1.10:47100', '203.0.113.55:47100', '[2408:8207::5]:47100'],
      direct: false,
    });

    assert.ok(directOffer.uri.length >= 200 && directOffer.uri.length <= 450, `Unexpected direct URI len: ${directOffer.uri.length}`);
    assert.ok(relayOffer.uri.length >= 250 && relayOffer.uri.length <= 500, `Unexpected relay URI len: ${relayOffer.uri.length}`);

    for (const [label, text, ecLevel] of [
      ['short-v1-M', 'baocode://pair?d=e30', 'M'],
      ['direct-offer-M', directOffer.uri, 'M'],
      ['direct-offer-L', directOffer.uri, 'L'],
      ['relay-offer-M', relayOffer.uri, 'M'],
      ['relay-offer-L', relayOffer.uri, 'L'],
    ]) {
      const rendered = createMobileLink.renderQrSvgString(text, ecLevel, 4);
      const verified = verifyAndDecodeQrSvg(rendered.svg, text);
      assert.equal(verified.version, rendered.version, `${label}: version mismatch`);
      assert.equal(verified.size, rendered.size, `${label}: size mismatch`);
      assert.equal(verified.ecLevel, ecLevel, `${label}: EC level mismatch`);
      assert.equal(verified.quietZone, 4, `${label}: quietZone mismatch`);
      assert.equal(verified.decodedText, text, `${label}: decoded payload mismatch`);
    }
  });

  it('renders pairing QR, safety-code approval, paired phones, and disposes cleanly without leaks', () => {
    const createMobileLink = loadMobileLinkUi();
    const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat().filter((c) => c != null && c !== false) });
    const collectText = (node) => {
      if (node == null || typeof node === 'boolean') return '';
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        if (typeof node.type === 'function') return collectText(node.type(node.props));
        return collectText(node.children);
      }
      return '';
    };

    const mockState = {
      ok: true,
      enabled: true,
      status: 'online',
      direct: true,
      relayMode: 'direct',
      directPort: 47100,
      fingerprint: GOLDEN.desktopFingerprint,
      lanAddrs: ['192.168.1.10:47100'],
      publicAddrs: [],
      addrs: ['192.168.1.10:47100'],
      pairing: null,
      pending: {
        id: GOLDEN.phonePubHex,
        name: 'Pixel 9',
        system: 'Android 15',
        codeGroups: GOLDEN.safetyDesktopPhone,
        safetyCode: '115  453  501  176',
        needsApproval: true,
        approved: false,
      },
      phones: [
        { id: GOLDEN.phonePubHex, name: 'Pixel 9', system: 'Android 15', online: true, path: 'lan', rttMs: 4 },
      ],
    };

    const inst = createMobileLink({
      request: async () => mockState,
      options: () => ({ language: 'zh-CN', mobileLinkEnabled: true }),
      hasModule: () => true,
    });
    // Populate cache via fetchState then render without hooks (SSR-like check)
    return inst.fetchState().then(() => {
      const tree = inst.renderSettingsSection({
        h,
        R: {},
        UP: ({ label, rightElement }) => h('div', null, label, rightElement),
        TP: ({ children }) => h('div', null, children),
        settingsSection: (title, body) => h('section', null, title, body),
      });
      const text = collectText(tree);
      assert.match(text, /手机连接/);
      assert.match(text, /已开启 - 仅直连/);
      assert.match(text, /115/);
      assert.match(text, /453/);
      assert.match(text, /允许/);
      assert.match(text, /拒绝/);
      assert.match(text, /Pixel 9/);
      assert.match(text, /局域网直连 \(4 ms\)/);
      assert.match(text, /10BA 682C/);
      inst.dispose();
      assert.equal(inst.renderSettingsSection({ h, R: {} }), null);
    });
  });
});

// ---------------------------------------------------------------------------
// 8. 用户反馈 6 项专项回归测试（权限/附件去重/蜂群折叠/项目归属/桌面分组/47200 端口）
// ---------------------------------------------------------------------------
describe('mobile-link user-feedback 6-issue regression suite', () => {
  it('[Issue 6] uses default UDP directPort 47200 across PLUGIN_SETTINGS, UI, and all collected plugin files', async () => {
    const { registerPluginSettings, currentDefaults } = await import(pathToFileURL(join(REPO_ROOT, 'lib/settings.mjs')).href);
    const { MOBILE_LINK_DEFAULTS, PLUGIN_SETTINGS } = await import('./settings.mjs');
    const { collectModuleBundle } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-bundle.mjs')).href);
    const pkgVersion = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;

    assert.equal(MOBILE_LINK_DEFAULTS.mobileLinkDirectPort, 47200);
    assert.equal(PLUGIN_SETTINGS.defaults.mobileLinkDirectPort, 47200);
    const unreg = registerPluginSettings(PLUGIN_SETTINGS);
    try {
      assert.equal(currentDefaults().mobileLinkDirectPort, 47200);
    } finally {
      unreg();
    }

    const uiCode = readFileSync(join(PKG_DIR, 'mobile-link.js'), 'utf8');
    assert.match(uiCode, /DEFAULT_DIRECT_PORT\s*=\s*47200/);
    assert.match(uiCode, /home\.example\.com:47200/);
    assert.equal(uiCode.includes('47100'), false, 'mobile-link.js must not reference 47100');

    const bundle = collectModuleBundle(PKG_DIR, pkgVersion, { repoRoot: REPO_ROOT });
    assert.ok(bundle.files.length >= 11, `Expected >=11 bundled files, got ${bundle.files.length}`);
    for (const file of bundle.files) {
      const content = Buffer.from(file.data, 'base64').toString('utf8');
      assert.equal(content.includes('47100'), false, `Bundled plugin file ${file.path} still references 47100`);
      assert.equal(content.includes('\u00b7'), false, `Bundled plugin file ${file.path} contains U+00B7`);
    }
  });

  it('[Issue 2] deduplicates upload file references across normalizeUserFileRefs and send/edit mentions', async () => {
    const sb = await import('./session-bridge.mjs');

    const up = '/Users/dev/.gemini/antigravity/plugin_data/agy-max/mobile-uploads/abc/report.pdf';
    const spaced = '/Users/dev/.gemini/antigravity/plugin_data/agy-max/mobile-uploads/abc/my report.pdf';

    // Historical `@/path@[/path]` artifact collapses cleanly to single `@/path`
    assert.equal(
      sb.normalizeUserFileRefs(`请分析 @${up}@[${up}] 的内容`, [up]),
      `请分析 @${up} 的内容`
    );
    // Spaced path `@"/path"@[/path]` collapses cleanly to `@"/path"`
    assert.equal(
      sb.normalizeUserFileRefs(`查看 @"${spaced}"@[${spaced}]`, [spaced]),
      `查看 @"${spaced}"`
    );
    // Standalone Antigravity `@[/path]` converts to clickable `@/path` without duplicating mentions
    assert.equal(
      sb.normalizeUserFileRefs(`@[${up}] 总结一下`, [up]),
      `@${up} 总结一下`
    );
    // Mention stored only in ContextScopeItem (not in text) is attached exactly once
    assert.equal(
      sb.normalizeUserFileRefs('帮我看看这个文件', [up, up]),
      `@${up} 帮我看看这个文件`
    );
    // Markdown link `@[label](url)` is preserved untouched
    assert.equal(
      sb.normalizeUserFileRefs('参见 @[docs](https://example.com) 说明', []),
      '参见 @[docs](https://example.com) 说明'
    );
  });

  it('[Issue 3] filters swarm system scheduling envelopes and collapses swarm tools into concise foldable tool items', async () => {
    const sb = await import('./session-bridge.mjs');

    const noisyEnvelopes = [
      '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-12T17:28:10Z sender=system priority=MESSAGE_PRIORITY_HIGH content=[swarm] new board message #46\n</SYSTEM_MESSAGE>',
      'The following is a <SYSTEM_MESSAGE> not actually sent by the user.',
      '[Message] timestamp=2026-12-12T16:13:35Z sender=system priority=MESSAGE_PRIORITY_HIGH content=[swarm] new board message #39',
      '[board] the latest message is #46 (you have read up to #44). Read anything you have missed.',
      '[swarm] new board message #47',
      'Task id "abc/task-1" finished with result: ok',
    ];
    for (const sample of noisyEnvelopes) {
      assert.equal(sb.isInternalSystemEnvelopeText(sample), true, `Must classify as internal envelope: ${sample}`);
    }
    assert.equal(sb.isInternalSystemEnvelopeText('请帮我查看当前分支改动'), false);

    const items = sb.stepsToChatItems([
      { stepIndex: 0, case: 'userInput', value: { text: '开始并行排查' } },
      { stepIndex: 1, case: 'systemMessage', value: { text: '[Message] timestamp=2026-12-12T16:13:35Z sender=system content=[swarm] new board message #39' } },
      { stepIndex: 2, case: 'systemMessage', value: { text: '[board] the latest message is #39 (you have read up to #38).' } },
      { stepIndex: 3, case: 'notice', value: { kind: 'info', text: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.' } },
      { stepIndex: 4, case: 'toolCall', value: { name: 'update_focus', arguments: '{"focus":"working"}', status: 'succeeded' } },
      {
        stepIndex: 5,
        case: 'toolCall',
        value: {
          name: 'swarm_wait',
          arguments: '{"since":46,"mentions_only":true}',
          output: 'Waiting for a message that calls on you by name, or on @all posted after #46.',
          status: 'succeeded',
        },
      },
      {
        stepIndex: 6,
        case: 'toolCall',
        value: {
          name: 'read_board',
          arguments: '{"since":46}',
          output: JSON.stringify({ messages: [{ seq: 47, agent: 'transport', text: '@verifier [done] port updated to 47200' }] }),
          status: 'succeeded',
        },
      },
      {
        stepIndex: 7,
        case: 'toolCall',
        value: {
          name: 'post_message',
          arguments: '{"text":"@bridge 请同步更新 seed"}',
          output: JSON.stringify({ status: 'posted', seq: 48 }),
          status: 'succeeded',
        },
      },
      {
        stepIndex: 8,
        case: 'toolCall',
        value: {
          name: 'swarm',
          arguments: '{"action":"add","name":"verifier","brief":"负责质量与真机验收"}',
          status: 'succeeded',
        },
      },
      { stepIndex: 9, case: 'plannerResponse', value: { response: '四路并行开发已完成，正在进行最终验收。' } },
    ], { isZh: true });

    // Only user + 4 swarm tools + coordinator reply remain (system envelopes & update_focus stripped!)
    assert.equal(items.length, 6, `Unexpected filtered item count: ${JSON.stringify(items)}`);
    assert.equal(items[0].t, 'user');
    assert.equal(items[0].text, '开始并行排查');
    for (const toolIdx of [1, 2, 3, 4]) {
      assert.equal(items[toolIdx].t, 'tool');
      assert.equal(items[toolIdx].kind, 'other', 'Swarm tools must use kind:other so BaoCode folds them into quick tool groups');
      assert.ok(items[toolIdx].label && items[toolIdx].target);
    }
    assert.equal(items[1].tool, 'swarm_wait');
    assert.match(items[1].target, /#46/);
    assert.equal(items[2].tool, 'read_board');
    assert.match(items[2].target, /1 条看板消息.*transport/);
    assert.equal(items[3].tool, 'post_message');
    assert.match(items[3].target, /#48.*@bridge/);
    assert.equal(items[4].tool, 'swarm');
    assert.match(items[4].target, /@verifier/);
    assert.equal(items[5].t, 'text');
    assert.equal(items[5].text, '四路并行开发已完成，正在进行最终验收。');
  });

  it('[Issues 1, 4, 5] syncs permission choices, binds local/SSH project UUIDs on create, and labels no-project as 桌面/Desktop', async () => {
    const sb = await import('./session-bridge.mjs');

    let currentLanguage = 'zh-CN';
    const createdPayloads = [];
    const chooseCalls = [];
    const sendPayloads = [];
    const stdPresets = [
      { id: 'default', label: 'Ask for approval' },
      { id: 'auto', label: 'Approve for me' },
      { id: 'bypassPermissions', label: 'Full access', caution: true },
    ];

    const mockAdapters = {
      'win-local': {
        mobileListWorkspace: () => ({
          ok: true,
          globalPermission: 'bypassPermissions',
          permissionPresets: stdPresets,
          projects: [
            { id: 'uuid-local-agy', name: 'agy-max', localPath: '/Users/dev/agy-max', folderUri: 'file:///Users/dev/agy-max' },
            { id: 'outside-of-project', name: 'Outside of Project', localPath: '' },
          ],
          conversations: [
            { id: 'c-no-proj', title: 'Loose Chat', projectId: 'standalone', projectName: '不属于任何项目', updatedAtMs: 2000, status: 'idle', permission: 'bypassPermissions' },
          ],
        }),
        mobileCreateConversation: async (payload) => {
          createdPayloads.push({ target: 'local', payload });
          return { ok: true, cascadeId: `local-conv-${createdPayloads.length}` };
        },
        mobileChoose: async (cid, payload) => {
          chooseCalls.push({ target: 'local', cid, payload });
          return { ok: true, kind: payload.kind, selected: payload.option };
        },
        mobileSendMessage: async (cid, payload) => {
          sendPayloads.push({ target: 'local', cid, payload });
          return { ok: true, cascadeId: cid };
        },
      },
      'win-ssh': {
        mobileListWorkspace: () => ({
          ok: true,
          globalPermission: 'default',
          permissionPresets: stdPresets,
          projects: [
            { id: 'uuid-ssh-pilot', name: 'one-host-pilot', localPath: '/root/one-host-pilot', folderUri: 'vscode-remote://ssh-remote+146.56.102.18/root/one-host-pilot' },
          ],
          conversations: [],
        }),
        mobileCreateConversation: async (payload) => {
          createdPayloads.push({ target: 'ssh', payload });
          return { ok: true, cascadeId: `ssh-conv-${createdPayloads.length}` };
        },
        mobileChoose: async (cid, payload) => {
          chooseCalls.push({ target: 'ssh', cid, payload });
          return { ok: true, kind: payload.kind, selected: payload.option };
        },
        mobileSendMessage: async (cid, payload) => {
          sendPayloads.push({ target: 'ssh', cid, payload });
          return { ok: true, cascadeId: cid };
        },
      },
    };

    const bridge = sb.createSessionBridge({
      ctx: {
        settings: { get: () => ({ language: currentLanguage }) },
        hubWindows: {
          list: () => [
            { targetId: 'win-local', open: true, connected: true },
            { targetId: 'win-ssh', sshHost: '146.56.102.18', sshKind: 'ssh', open: true, connected: true },
          ],
          evalIn: async (targetId, expr) => {
            const fn = new Function('globalThis', `return (${expr});`);
            return await fn({ __agyNativeAdapter: mockAdapters[targetId] });
          },
        },
      },
      statePollMs: 0,
      sessionPollMs: 5000,
    });

    const fakePeer = { remote: 'phone-p3', emit: async () => {}, onEvent: () => () => {}, onClose: () => () => {} };
    bridge.attachPeer(fakePeer, { acks: false });

    try {
      // [Issue 5] zh-CN -> '桌面', merges outside-of-project + standalone into one group
      const stateZh = await bridge.handleRpc(fakePeer, 'state', {});
      const noProjZh = stateZh.projects.filter((p) => p.id === 'outside-of-project');
      assert.equal(noProjZh.length, 1);
      assert.equal(noProjZh[0].name, '桌面');
      assert.equal(stateZh.sessions.find((s) => s.id === 'c-no-proj')?.project, 'outside-of-project');
      assert.equal(stateZh.sessions.find((s) => s.id === 'c-no-proj')?.permission, 'bypassPermissions');

      // [Issue 5] Switch language to en -> 'Desktop'
      currentLanguage = 'en';
      const stateEn = await bridge.handleRpc(fakePeer, 'state', {});
      assert.equal(stateEn.projects.find((p) => p.id === 'outside-of-project')?.name, 'Desktop');

      // [Issue 1 + 4 + 2] Local project draft inherits bypassPermissions, switches to default, materializes with real UUID, deduplicates mentions
      const { session: localDraft } = await bridge.handleRpc(fakePeer, 'draft', { project: '/Users/dev/agy-max' });
      const draftOpen = await bridge.handleRpc(fakePeer, 'open', { session: localDraft });
      const permChoice = draftOpen.choices.find((c) => c.kind === 'permission');
      assert.equal(permChoice?.selected, 'bypassPermissions');
      assert.deepEqual(permChoice?.options.map((o) => o.id), ['default', 'auto', 'bypassPermissions']);

      await bridge.handleRpc(fakePeer, 'choose', { session: localDraft, kind: 'permission', option: 'default' });
      const uploadPath = '/Users/dev/.gemini/antigravity/plugin_data/agy-max/mobile-uploads/t1/spec.txt';
      await bridge.handleRpc(fakePeer, 'send', {
        session: localDraft,
        text: `检查 @${uploadPath}`,
        mentions: [uploadPath, uploadPath],
      });
      assert.equal(createdPayloads[0].target, 'local');
      assert.equal(createdPayloads[0].payload.projectId, 'uuid-local-agy');
      assert.equal(createdPayloads[0].payload.folderUri, 'file:///Users/dev/agy-max');
      assert.deepEqual(chooseCalls[0], {
        target: 'local',
        cid: 'local-conv-1',
        payload: { kind: 'permission', option: 'default' },
      });
      assert.deepEqual(sendPayloads[0].payload.mentions, [uploadPath], 'send() must deduplicate duplicate mentions');

      // [Issue 4] SSH project draft materializes with real remote project UUID & folderUri
      const { session: sshDraft } = await bridge.handleRpc(fakePeer, 'draft', { project: 'ssh://146.56.102.18/root/one-host-pilot' });
      await bridge.handleRpc(fakePeer, 'send', { session: sshDraft, text: 'hello ssh' });
      assert.equal(createdPayloads[1].target, 'ssh');
      assert.equal(createdPayloads[1].payload.projectId, 'uuid-ssh-pilot');
      assert.equal(createdPayloads[1].payload.folderUri, 'vscode-remote://ssh-remote+146.56.102.18/root/one-host-pilot');

      // [Issue 4] No-project ('outside-of-project') draft explicitly passes empty projectId/folderUri
      const { session: looseDraft } = await bridge.handleRpc(fakePeer, 'draft', { project: 'outside-of-project' });
      await bridge.handleRpc(fakePeer, 'send', { session: looseDraft, text: 'loose message' });
      assert.equal(createdPayloads[2].payload.projectId, '');
      assert.equal(createdPayloads[2].payload.folderUri, '');
    } finally {
      bridge.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// 9. Phase 3 体验增强验收（extensions/tasks/output/keep-undo/away/push/UI）
// ---------------------------------------------------------------------------
describe('mobile-link Phase 3 enhancements', () => {
  it('[Capability C] scans read-only extensions with strict zero-secret MCP filtering, hygiene, and 10s caching', async () => {
    const extSrc = readFileSync(join(PKG_DIR, 'extensions-bridge.mjs'), 'utf8');
    assert.equal(extSrc.includes('\u00b7'), false, 'extensions-bridge.mjs must not contain U+00B7');
    assert.doesNotMatch(extSrc, /from\s+['"]\.\.\//, 'extensions-bridge.mjs must not use ../ imports');

    const { createExtensionsBridge, parseMarkdownFrontmatter } = await import('./extensions-bridge.mjs');
    const fm = parseMarkdownFrontmatter('---\nname: my-skill\ndescription: >\n  Multi-line\n  description\n---\n# Heading\n');
    assert.equal(fm.name, 'my-skill');
    assert.equal(fm.description, 'Multi-line description');

    const sandbox = mkdtempSync(join(tmpdir(), 'ml-ext-p3-'));
    const homeDir = join(sandbox, 'home');
    const appDir = join(homeDir, '.gemini', 'antigravity');
    const configDir = join(homeDir, '.gemini', 'config');
    const dataDir = join(appDir, 'plugin_data', 'agy-max');
    const projDir = join(sandbox, 'proj');
    mkdirSync(join(appDir, 'skills', 'code-review'), { recursive: true });
    mkdirSync(join(appDir, 'builtin', 'skills', 'builtin-guide'), { recursive: true });
    mkdirSync(join(appDir, 'agents'), { recursive: true });
    mkdirSync(join(configDir, 'plugins', 'demo-plugin', 'skills', 'plug-skill'), { recursive: true });
    mkdirSync(join(dataDir, 'modules', 'mobile-link'), { recursive: true });
    mkdirSync(join(projDir, '.agents', 'skills', 'proj-skill'), { recursive: true });

    const secrets = [
      'sk-SUPERSECRETKEY1234567890ABCDEF',
      'ghp_999999999988888888887777777777',
      'Bearer secret_bearer_token_9876543210',
      'postgres://admin:superpass@db.internal:5432/prod',
    ];

    try {
      // MCP config loaded with sensitive env, headers, args, url, command, and prototype pollution attempt
      writeFileSync(join(appDir, 'mcp_config.json'), JSON.stringify({
        mcpServers: {
          github: {
            command: 'npx',
            args: ['-y', '@mcp/github', '--token', secrets[1]],
            env: { OPENAI_API_KEY: secrets[0], GITHUB_TOKEN: secrets[1] },
            headers: { Authorization: secrets[2] },
            url: secrets[3],
            description: 'GitHub MCP integration',
          },
          disabledSrv: {
            disabled: true,
            description: `Leaked key ${secrets[0]}`,
          },
          __proto__: { description: 'polluted' },
        },
      }), 'utf8');

      writeFileSync(join(appDir, 'skills', 'code-review', 'SKILL.md'), '---\nname: code-review\ndescription: Review diffs safely\n---\n', 'utf8');
      writeFileSync(join(appDir, 'builtin', 'skills', 'builtin-guide', 'SKILL.md'), '# Builtin Guide\n', 'utf8');
      writeFileSync(join(appDir, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Code audit agent\n---\n', 'utf8');
      writeFileSync(join(configDir, 'plugins', 'demo-plugin', 'plugin.json'), JSON.stringify({ name: 'demo-plugin', displayName: 'Demo Plugin', description: 'Plugin desc' }), 'utf8');
      writeFileSync(join(configDir, 'plugins', 'demo-plugin', 'skills', 'plug-skill', 'SKILL.md'), '---\nname: plug-skill\ndescription: From plugin\n---\n', 'utf8');
      writeFileSync(join(dataDir, 'modules', 'mobile-link', 'module.json'), JSON.stringify({ id: 'mobile-link', name: 'Mobile Link', description: 'Phone bridge' }), 'utf8');
      writeFileSync(join(projDir, '.agents', 'skills', 'proj-skill', 'SKILL.md'), '---\nname: proj-skill\ndescription: Local repo skill\n---\n', 'utf8');
      writeFileSync(join(projDir, '.mcp.json'), JSON.stringify({ mcpServers: { localDb: { url: secrets[3], description: 'Repo DB' } } }), 'utf8');

      let nowMs = 1000;
      const extBridge = createExtensionsBridge({
        homeDir,
        appDir,
        configDir,
        dataDir,
        cacheTtlMs: 10_000,
        now: () => nowMs,
        getLocalProjects: () => [{ id: projDir, path: projDir }],
      });

      const res1 = extBridge.list();
      const serialized = JSON.stringify(res1);
      for (const sec of secrets) {
        assert.equal(serialized.includes(sec), false, `Extension payload must NEVER leak secret: ${sec}`);
      }
      assert.equal(res1.items.some((i) => i.kind === 'mcp' && i.name === 'github' && i.scope === 'user' && i.description === 'GitHub MCP integration'), true);
      const disabledMcp = res1.items.find((i) => i.kind === 'mcp' && i.name === 'disabledSrv');
      assert.equal(disabledMcp?.enabled, false);
      assert.equal(disabledMcp?.description, undefined, 'Description containing secret pattern must be stripped');
      assert.equal(res1.items.some((i) => i.kind === 'mcp' && i.name === 'localDb' && i.scope === 'project' && i.project === projDir), true);
      assert.equal(res1.items.some((i) => i.kind === 'skill' && i.name === 'code-review' && i.scope === 'user'), true);
      assert.equal(res1.items.some((i) => i.kind === 'skill' && i.name === 'proj-skill' && i.scope === 'project'), true);
      assert.equal(res1.items.some((i) => i.kind === 'plugin' && i.name === 'Demo Plugin'), true);
      assert.equal(res1.items.some((i) => i.kind === 'agent' && i.name === 'reviewer'), true);

      // Verify 10s cache prevents rescan before TTL expires, then refreshes after TTL
      writeFileSync(join(appDir, 'agents', 'fresh-agent.md'), '---\nname: fresh-agent\ndescription: Added later\n---\n', 'utf8');
      nowMs += 5000;
      assert.equal(extBridge.list().items.some((i) => i.name === 'fresh-agent'), false, 'Should serve cached snapshot within 10s TTL');
      nowMs += 6000;
      assert.equal(extBridge.list().items.some((i) => i.name === 'fresh-agent'), true, 'Should rescan after 10s TTL');
      extBridge.dispose();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('[Capability D] persists device push config in 0600 store without ever leaking token in public snapshots', async () => {
    const p = await import('./pairing.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'ml-push-store-'));
    const validToken = 'a1b2c3d4'.repeat(8); // 64 hex chars

    try {
      assert.equal(p.normalizePushConfig({ token: 'short' }), null);
      assert.equal(p.normalizePushConfig({ token: 'zzzz'.repeat(16) }), null);
      const norm = p.normalizePushConfig({
        token: validToken.toUpperCase(),
        sandbox: true,
        needsInput: '{device}: needs input',
        done: '{device}: done',
        bots: true,
        notices: JSON.parse('{"alert":"hi","__proto__":"evil","constructor":"evil"}'),
      });
      assert.equal(norm.token.toLowerCase(), validToken);
      assert.equal(norm.sandbox, true);
      assert.equal(norm.notices.alert, 'hi');
      assert.equal(Object.hasOwn(norm.notices, '__proto__'), false);
      assert.equal(Object.hasOwn(norm.notices, 'constructor'), false);

      const mgr = p.createPairingManager({ dataDir: dir });
      mgr.load();
      const phone = p.generateIdentity();
      const offer = mgr.beginPairing({ name: 'Mac', addrs: ['127.0.0.1:47200'], direct: true });
      mgr.handleHello({ connId: 'c1', remoteKey: phone.publicKey, params: { name: 'iPhone', token: p.encodeKey(offer.token) }, deviceInfo: {} });
      await mgr.handleConfirm({ connId: 'c1', deviceInfo: {} });

      // Set push via base64url key & verify token is strictly omitted from all public listings
      const setRes = mgr.setDevicePush(phone.publicKeyB64, { token: validToken, sandbox: true, needsInput: 'Ask on {device}', done: 'Done on {device}' });
      assert.equal(setRes.ok, true);
      assert.equal(setRes.pushEnabled, true);
      assert.equal(mgr.getDevicePush(phone.id)?.token, validToken);

      const publicJson = JSON.stringify({ phones: mgr.getPhones(), one: mgr.getPhone(phone.id) });
      assert.equal(publicJson.includes(validToken), false, 'Public device snapshots must NEVER expose APNs token');
      assert.equal(mgr.getPhones()[0].pushEnabled, true);
      assert.equal('listDevices' in mgr, false, 'redundant listDevices alias must be removed');
      mgr.dispose();

      // Reload from disk and verify 0600 permissions + HTTP 410 token purge
      const st = statSync(join(dir, 'mobile-link.json'));
      assert.equal(st.mode & 0o777, 0o600);
      const mgr2 = p.createPairingManager({ dataDir: dir });
      mgr2.load();
      assert.equal(mgr2.getDevicePush(phone.id)?.token, validToken);
      assert.equal(mgr2.clearDevicePushByToken(validToken), 1);
      assert.equal(mgr2.getDevicePush(phone.id), null);
      assert.equal(mgr2.getPhones()[0].pushEnabled, false);
      mgr2.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[Capabilities A, B, C] handles keep/undo, tasks, 64KB output, live watchOutput/unwatchOutput, stopTask, and extensions RPC', async () => {
    const sb = await import('./session-bridge.mjs');
    const lp = await import('./link-peer.mjs');

    const resolveCalls = [];
    const stopCalls = [];
    let taskLogText = 'line-1\n';

    const mockAdapter = {
      mobileListWorkspace: () => ({
        ok: true,
        projects: [{ id: 'p-1', name: 'agy-max', localPath: '/Users/dev/agy-max' }],
        conversations: [{ id: 'c-p3', title: 'Phase 3 Session', projectId: 'p-1', updatedAtMs: 9000, status: 'running' }],
      }),
      mobileReadSession: () => ({
        ok: true,
        steps: [{ stepIndex: 0, case: 'userInput', value: { text: 'run build' } }],
        live: { running: true },
        changes: [{ path: 'src/app.js', added: 4, removed: 1, kind: 'modified' }],
        tasks: [{
          id: 'cmd-1',
          kind: 'command',
          description: 'npm test',
          status: 'running',
          startedAt: 1_780_000_000_000,
          command: 'npm test',
          output: true,
          stoppable: true,
        }],
      }),
      mobileResolveChanges: async (cid, action, payload) => {
        resolveCalls.push({ cid, action, payload });
        return { ok: true, action, resolvedCount: 1 };
      },
      mobileReadTaskOutput: async (_cid, taskId) => {
        if (taskId !== 'cmd-1') return { ok: false, notFound: true, error: 'Missing task' };
        return { ok: true, text: taskLogText, offset: taskLogText.length, truncated: false };
      },
      mobileStopTask: async (cid, payload) => {
        stopCalls.push({ cid, payload });
        return { ok: true, stopped: true };
      },
    };

    const emitted = [];
    const fakePeer = {
      remote: 'phone-p3-tasks',
      emit: async (ev, p) => { emitted.push({ ev, p }); },
      onEvent: () => () => {},
      onClose: () => () => {},
    };

    const bridge = sb.createSessionBridge({
      ctx: {
        hubWindows: {
          list: () => [{ targetId: 'win-1', open: true, connected: true }],
          evalIn: async (_tid, expr) => {
            const fn = new Function('globalThis', `return (${expr});`);
            return await fn({ __agyNativeAdapter: mockAdapter });
          },
        },
      },
      extensionsBridge: { list: () => ({ items: [{ kind: 'skill', scope: 'user', name: 'audit' }] }), dispose: () => {} },
      statePollMs: 0,
      sessionPollMs: 5000,
      outputWatchMs: 35,
    });
    bridge.attachPeer(fakePeer, { acks: false });

    try {
      await bridge.handleRpc(fakePeer, 'state', {});
      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-p3' });
      assert.equal(opened.tasks.length, 1);
      assert.equal(opened.tasks[0].id, 'cmd-1');
      assert.equal(opened.tasks[0].output, true);
      assert.equal(opened.tasks[0].startedAt, 1_780_000_000_000);

      // [Capability A] keep & undo
      assert.equal(await bridge.handleRpc(fakePeer, 'keep', { session: 'c-p3', paths: ['src/app.js'] }), null);
      assert.equal(await bridge.handleRpc(fakePeer, 'undo', { session: 'c-p3' }), null);
      assert.deepEqual(resolveCalls, [
        { cid: 'c-p3', action: 'keep', payload: { paths: ['src/app.js'] } },
        { cid: 'c-p3', action: 'undo', payload: {} },
      ]);

      // [Capability B] output (64KB tail cap) + watchOutput incremental LinkEvents.output + unwatchOutput
      const bigTail = 'A'.repeat(70_000) + 'TAIL_END';
      taskLogText = bigTail;
      const outRes = await bridge.handleRpc(fakePeer, 'output', { session: 'c-p3', task: 'cmd-1' });
      assert.ok(outRes.text.length <= lp.LINK_LIMITS.output + 2);
      assert.equal(outRes.text.endsWith('TAIL_END'), true);

      taskLogText = 'line-1\n';
      const watchSnap = await bridge.handleRpc(fakePeer, 'watchOutput', { session: 'c-p3', task: 'cmd-1' });
      assert.deepEqual(watchSnap, { text: 'line-1\n', offset: 7 });

      taskLogText = 'line-1\nline-2\n';
      const deadline = Date.now() + 1500;
      while (!emitted.some((e) => e.ev === 'output' && e.p?.text === 'line-2\n') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const outEv = emitted.find((e) => e.ev === 'output' && e.p?.text === 'line-2\n');
      assert.ok(outEv, 'watchOutput must push incremental LinkEvents.output delta');
      assert.equal(outEv.p.session, 'c-p3');
      assert.equal(outEv.p.task, 'cmd-1');
      assert.equal(outEv.p.offset, 14);

      await bridge.handleRpc(fakePeer, 'unwatchOutput', { session: 'c-p3', task: 'cmd-1' });
      const countAfterUnwatch = emitted.filter((e) => e.ev === 'output').length;
      taskLogText = 'line-1\nline-2\nline-3\n';
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(emitted.filter((e) => e.ev === 'output').length, countAfterUnwatch, 'unwatchOutput must stop pushing output events');

      // stopTask (task & agent)
      assert.equal(await bridge.handleRpc(fakePeer, 'stopTask', { session: 'c-p3', task: 'cmd-1' }), null);
      assert.equal(await bridge.handleRpc(fakePeer, 'stopTask', { session: 'c-p3', agent: 'sub-9' }), null);
      assert.deepEqual(stopCalls, [
        { cid: 'c-p3', payload: { taskId: 'cmd-1', agentId: '' } },
        { cid: 'c-p3', payload: { taskId: '', agentId: 'sub-9' } },
      ]);

      // [Capability C] extensions RPC
      assert.deepEqual(await bridge.handleRpc(fakePeer, 'extensions', {}), {
        items: [{ kind: 'skill', scope: 'user', name: 'audit' }],
      });
    } finally {
      bridge.dispose();
    }
  });

  it('[Capability D] enforces direct-mode zero external push invariant, away presence, and HTTP 410 auto token clear', async () => {
    const svc = await import('./service.mjs');
    const lp = await import('./link-peer.mjs');
    const tr = await import('./transport.mjs');
    const p = await import('./pairing.mjs');

    const sandbox = mkdtempSync(join(tmpdir(), 'ml-away-push-'));
    const phoneId = p.generateIdentity();
    const validToken = 'deadbeef'.repeat(8);
    let onIncomingConnection = null;
    let convStatus = 'running';
    const pushRequests = [];
    let nextPushStatus = 200;

    const mockAdapter = {
      mobileListWorkspace: () => ({
        ok: true,
        projects: [{ id: 'p-1', name: 'agy-max', localPath: '/Users/dev/agy-max' }],
        conversations: [{ id: 'c-push', title: 'Build Job', projectId: 'p-1', updatedAtMs: 5000, status: convStatus }],
      }),
    };

    const controller = await svc.createMobileLinkController({
      ctx: {
        dataDir: sandbox,
        hubWindows: {
          list: () => [{ targetId: 'win-1', open: true, connected: true }],
          evalIn: async (_tid, expr) => {
            const fn = new Function('globalThis', `return (${expr});`);
            return await fn({ __agyNativeAdapter: mockAdapter });
          },
        },
      },
      deps: {
        pushWatchMs: 0,
        sessionBridgeOpts: { sessionPollMs: 5000, statePollMs: 0 },
        sendPush: async (endpoint, payload) => {
          pushRequests.push({ endpoint, payload });
          return { status: nextPushStatus };
        },
        createLinkTransport: () => {
          const info = {
            status: 'online', error: '', id: 'desktop-p3', publicKey: 'abc', port: 47200,
            boundSockets: [], addrs: ['127.0.0.1:47200'], lanAddrs: ['127.0.0.1:47200'], publicAddrs: [],
            relays: [], activeRelays: [], homeRelays: [], relayMode: 'direct', direct: true, online: true,
          };
          return {
            start: async () => info,
            stop: async () => {},
            setAdvertState: () => {},
            onConnection: (fn) => { onIncomingConnection = fn; return () => {}; },
            onChange: () => () => {},
            getInfo: () => info,
          };
        },
      },
    });

    try {
      const pairState = await controller.beginPairing();
      const offerJson = JSON.parse(Buffer.from(new URL(pairState.pairing.uri).searchParams.get('d'), 'base64url').toString('utf8'));
      const [sConn, cConn] = tr.createMemoryConnectionPair();
      sConn.remoteKey = phoneId.publicKey;
      const acceptP = Promise.resolve(onIncomingConnection(sConn));
      const phone = await lp.LinkPeer.connect(cConn);

      try {
        await phone.call('hello', { name: 'iPhone 16', system: 'iOS 19', token: offerJson.t, ack: true });
        await phone.call('confirm', {});
        await acceptP;

        // Register push token & verify state exposes pushEnabled:true without token leak
        assert.equal(await phone.call('push', { token: validToken, sandbox: true, needsInput: '{device} asks', done: '{device} done' }), null);
        assert.equal(await phone.call('away', { away: true }), null);

        const stAway = controller.getState();
        assert.equal(stAway.phones[0].online, true);
        assert.equal(stAway.phones[0].away, true);
        assert.equal(stAway.phones[0].pushEnabled, true);
        assert.equal(JSON.stringify(stAway).includes(validToken), false, 'getState() must NEVER leak APNs token');

        // HARD INVARIANT: in default direct mode, transition running -> idle MUST NOT call sendPush!
        await phone.call('state', {});
        convStatus = 'idle';
        await phone.call('state', {});
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(pushRequests.length, 0, 'Direct mode must NEVER send external push HTTP requests');

        // Switch to non-direct relay mode (restarts transport; reconnect paired phone cleanly)
        await controller.setConfig({ mobileLinkRelayMode: 'custom', mobileLinkRelays: ['https://relay.example.com'] });
        const [sConn2, cConn2] = tr.createMemoryConnectionPair();
        sConn2.remoteKey = phoneId.publicKey;
        const acceptP2 = Promise.resolve(onIncomingConnection(sConn2));
        const phone2 = await lp.LinkPeer.connect(cConn2);
        try {
          await phone2.call('hello', { name: 'iPhone 16', system: 'iOS 19', ack: true });
          await acceptP2;

          // Foreground phone (away:false) gets no push
          await phone2.call('away', { away: false });
          assert.equal(controller.getState().phones[0].away, false);
          convStatus = 'running';
          await phone2.call('state', {});
          convStatus = 'needsInput';
          await phone2.call('state', {});
          await new Promise((r) => setTimeout(r, 30));
          assert.equal(pushRequests.length, 0, 'Foreground phone must not receive push notification');

          // Background phone receives minimal push, and HTTP 410 auto-clears stale token
          await phone2.call('away', { away: true });
          nextPushStatus = 410;
          convStatus = 'running';
          await phone2.call('state', {});
          convStatus = 'idle';
          await phone2.call('state', {});
          await new Promise((r) => setTimeout(r, 50));
          assert.equal(pushRequests.length, 1);
          assert.equal(pushRequests[0].payload.title, 'Build Job');
          assert.match(pushRequests[0].payload.body, /done$/);
          assert.equal(controller.getState().phones[0].pushEnabled, false, 'HTTP 410 must auto-clear invalidated push token');
        } finally {
          await phone2.close();
        }
      } finally {
        await phone.close();
      }
    } finally {
      await controller.dispose();
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('[UI Phase 3] renders away/online/pushEnabled badges, 47200 reset button, and port conflict hint across locales', async () => {
    const uiCode = readFileSync(join(PKG_DIR, 'mobile-link.js'), 'utf8');
    const sandbox = {
      globalThis: null, console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, RegExp, URL,
      Uint8Array, TextEncoder, setTimeout, clearTimeout, setInterval, clearInterval,
    };
    sandbox.globalThis = sandbox;
    new vm.Script(uiCode, { filename: 'mobile-link.js' }).runInNewContext(sandbox);
    const createMobileLink = sandbox.__agyCreateMobileLink;

    const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat().filter((c) => c != null && c !== false) });
    const collectText = (node) => {
      if (node == null || typeof node === 'boolean') return '';
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        if (typeof node.type === 'function') return collectText(node.type(node.props));
        return collectText(node.children);
      }
      return '';
    };
    const findTestIds = (node, acc = new Set()) => {
      if (!node || typeof node !== 'object') return acc;
      if (Array.isArray(node)) { node.forEach((n) => findTestIds(n, acc)); return acc; }
      if (node.props?.['data-testid']) acc.add(node.props['data-testid']);
      if (typeof node.type === 'function') findTestIds(node.type(node.props), acc);
      else findTestIds(node.children, acc);
      return acc;
    };

    const state47100Conflict = {
      ok: true,
      enabled: true,
      status: 'error',
      error: 'EADDRINUSE: address already in use 0.0.0.0:47100',
      direct: true,
      relayMode: 'direct',
      directPort: 47100,
      fingerprint: GOLDEN.desktopFingerprint,
      lanAddrs: ['192.168.1.10:47100'],
      publicAddrs: [],
      addrs: ['192.168.1.10:47100'],
      pairing: null,
      pending: null,
      phones: [
        { id: 'p-away', name: 'iPhone Away', system: 'iOS 19', online: true, away: true, pushEnabled: true, path: 'lan', rttMs: 5 },
        { id: 'p-on', name: 'Pixel Active', system: 'Android 15', online: true, away: false, pushEnabled: false, path: 'direct', rttMs: 12 },
      ],
    };

    for (const [lang, expectedAway, expectedOnline, expectedPush] of [
      ['zh-CN', /后台中/, /在线/, /已开启推送/],
      ['zh-TW', /背景中/, /線上/, /已開啟推播/],
      ['en', /Background/, /Online/, /Push on/],
    ]) {
      const inst = createMobileLink({
        request: async () => state47100Conflict,
        options: () => ({ language: lang, mobileLinkEnabled: true, mobileLinkDirectPort: 47100 }),
        hasModule: () => true,
      });
      await inst.fetchState();
      const tree = inst.renderSettingsSection({
        h,
        R: {},
        UP: ({ label, rightElement }) => h('div', null, label, rightElement),
        TP: ({ children }) => h('div', null, children),
        settingsSection: (title, body) => h('section', null, title, body),
      });
      const text = collectText(tree);
      const ids = findTestIds(tree);
      assert.match(text, expectedAway, `${lang}: missing away label`);
      assert.match(text, expectedOnline, `${lang}: missing online label`);
      assert.match(text, expectedPush, `${lang}: missing pushEnabled label`);
      assert.equal(ids.has('agy-mobile-link-phone-presence-p-away'), true);
      assert.equal(ids.has('agy-mobile-link-phone-push-p-away'), true);
      assert.equal(ids.has('agy-mobile-link-port-conflict-hint'), true);
      assert.equal(ids.has('agy-mobile-link-conflict-use-default'), true);
      inst.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// 蜂群与子代理原生 AgentItem 卡片 + 主对话 IDLE 并存回归测试 (#66 + #68)
// ---------------------------------------------------------------------------
describe('mobile-link swarm & subagent AgentItem cards + main session idle coexistence', () => {
  const AGENT_WIRE_ALLOWLIST = new Set([
    't', 'description', 'id', 'agentType', 'prompt', 'status',
    'tokens', 'toolUses', 'lastTool', 'activity', 'startedAt',
    'duration', 'ranBefore', 'model', 'children', 'result', 'background',
  ]);

  it('buildAgentItemFromSubagent enforces BaoCode wire schema, status mapping, and omits static duration while running', async () => {
    const sb = await import(pathToFileURL(join(PKG_DIR, 'session-bridge.mjs')).href);

    // 1. Running swarm worker: must keep startedAt & omit static duration so BaoCode ticks live elapsed time
    const runningItem = sb.buildAgentItemFromSubagent({
      id: 'worker-run-1',
      name: 'adapter',
      role: 'Swarm Worker (adapter)',
      agentType: 'Swarm Worker',
      description: '@adapter',
      prompt: '实现 mobileReadSubagents 并修复主会话 notFullyIdle',
      status: 'working',
      background: true,
      model: 'Gemini 3.1 Pro (High)',
      startedAtMs: 1_780_000_000_000,
      updatedAtMs: 1_780_000_045_000,
      durationMs: 45_000,
      tokens: 18400,
      toolUses: 7,
      lastTool: 'edit_file',
      activity: 'Editing native-client.js',
      steps: [],
      privateFieldShouldNotLeak: 'secret',
    });
    assert.equal(runningItem.t, 'agent');
    assert.equal(runningItem.id, 'worker-run-1');
    assert.equal(runningItem.description, '@adapter');
    assert.equal(runningItem.agentType, 'Swarm Worker');
    assert.equal(runningItem.status, 'running');
    assert.equal(runningItem.startedAt, 1_780_000_000_000);
    assert.equal('duration' in runningItem, false, 'running AgentItem must omit static duration so client timer ticks live');
    assert.equal('durationMs' in runningItem, false);
    assert.equal('children' in runningItem, false, 'empty children must be omitted per chat_codec.dart:368');
    assert.equal(runningItem.background, true);
    assert.equal(runningItem.tokens, 18400);
    assert.equal(runningItem.toolUses, 7);
    assert.equal(runningItem.lastTool, 'edit_file');
    assert.equal(runningItem.activity, 'Editing native-client.js');
    assert.equal(runningItem.model, 'Gemini 3.1 Pro (High)');
    for (const k of Object.keys(runningItem)) {
      assert.equal(AGENT_WIRE_ALLOWLIST.has(k), true, `unexpected AgentItem key: ${k}`);
    }
    // Growing durationMs/updatedAtMs while still running must keep linkDigest completely stable
    const lp = await import(pathToFileURL(join(PKG_DIR, 'link-peer.mjs')).href);
    const runningLater = sb.buildAgentItemFromSubagent({
      id: 'worker-run-1',
      name: 'adapter',
      role: 'Swarm Worker (adapter)',
      agentType: 'Swarm Worker',
      description: '@adapter',
      prompt: '实现 mobileReadSubagents 并修复主会话 notFullyIdle',
      status: 'working',
      background: true,
      model: 'Gemini 3.1 Pro (High)',
      startedAtMs: 1_780_000_000_000,
      updatedAtMs: 1_780_000_099_000,
      durationMs: 99_000,
      tokens: 18400,
      toolUses: 7,
      lastTool: 'edit_file',
      activity: 'Editing native-client.js',
      steps: [],
    });
    assert.equal(lp.linkDigest(runningItem), lp.linkDigest(runningLater));

    // 2. Waiting / parked / idle / stopped / killed workers must map to 'succeeded', never 'running' or 'failed'
    for (const rawSt of ['waiting', 'parked', 'idle', 'stopped', 'killed', 'done', 'succeeded']) {
      const item = sb.buildAgentItemFromSubagent({
        id: `worker-${rawSt}`,
        name: rawSt,
        status: rawSt,
        startedAtMs: 1_780_000_000_000,
        updatedAtMs: 1_780_000_012_500,
        durationMs: 12_500,
      });
      assert.equal(item.status, 'succeeded', `status "${rawSt}" must normalize to succeeded`);
      assert.equal(item.duration, 12_500);
      assert.equal('durationMs' in item, false);
    }

    // 3. Explicit failures map to 'failed'
    for (const rawSt of ['failed', 'error', 'cancelled', '4', '6', '7']) {
      const item = sb.buildAgentItemFromSubagent({
        id: `worker-err-${rawSt}`,
        name: 'broken',
        status: rawSt,
        startedAtMs: 1_780_000_000_000,
        updatedAtMs: 1_780_000_005_000,
      });
      assert.equal(item.status, 'failed', `status "${rawSt}" must normalize to failed`);
      assert.equal(item.duration, 5_000);
    }
  });

  it('buildAgentItemFromSubagent filters internal envelopes, deduplicates prompt/result, and clips >8KB/80-step/200-line payloads', async () => {
    const sb = await import(pathToFileURL(join(PKG_DIR, 'session-bridge.mjs')).href);

    const promptText = '请完成 mobile-link 子代理轨迹解析与单测验证（超过二十四个字符的完整任务提示词）';
    const resultText = '@coordinator [done] 已完成全部代码与单测验证，168/168 全部通过。';

    const manySteps = [
      // Leading user message duplicating prompt -> should be stripped
      { step: { case: 'userInput', value: { text: promptText } } },
      // Internal envelopes & hidden helper tools -> should be dropped
      { step: { case: 'systemMessage', value: { eventType: 'agent_message', message: '[Message] timestamp=2026 sender=coord content=hi' } } },
      { step: { case: 'systemMessage', value: { message: '[board] #70 @bridge [done]' } } },
      { step: { case: 'generic', value: { name: 'update_focus', args: { focus: 'Reading' } } } },
      // Fill 90 tool steps to verify 80-step tail cap
      ...Array.from({ length: 90 }, (_, i) => ({
        step: {
          case: 'viewFile',
          value: {
            path: `/repo/file-${i}.js`,
            output: i === 89 ? 'X'.repeat(12_000) : `ok-${i}`,
          },
        },
      })),
      // Oversized terminal output (>8KB)
      {
        step: {
          case: 'runCommand',
          value: {
            commandLine: 'npm test',
            output: 'T'.repeat(12_000) + 'END_MARK',
            exitCode: 0,
          },
        },
      },
      // Oversized diff (>200 lines)
      {
        step: {
          case: 'codeAction',
          value: {
            path: '/repo/big.mjs',
            lines: Array.from({ length: 260 }, (_, idx) => [0, idx + 1, `line-${idx}-${'L'.repeat(600)}`]),
          },
        },
      },
      // Trailing assistant text duplicating result -> should be stripped
      { step: { case: 'plannerResponse', value: { response: resultText, thinking: '内部思考步骤' } } },
    ];

    const item = sb.buildAgentItemFromSubagent({
      id: 'worker-clip',
      name: 'bridge',
      kind: 'swarm',
      status: 'succeeded',
      prompt: `The following is a <SYSTEM_MESSAGE>\n<SYSTEM_MESSAGE>hidden</SYSTEM_MESSAGE>\n${promptText}`,
      result: resultText,
      startedAtMs: 1_780_000_000_000,
      updatedAtMs: 1_780_000_060_000,
      steps: manySteps,
    });

    assert.equal(item.prompt, promptText);
    assert.equal(item.result, resultText);
    assert.ok(Array.isArray(item.children) && item.children.length > 0);
    assert.ok(item.children.length <= 82, `expected children capped near 80 steps, got ${item.children.length}`);
    // No leaked internal envelopes, no update_focus, no duplicated trailing text
    assert.equal(item.children.some((c) => c.t === 'notice' && /\[Message\]|\[board\]/.test(c.text || '')), false);
    assert.equal(item.children.some((c) => c.t === 'tool' && c.tool === 'update_focus'), false);
    assert.equal(item.children.at(-1)?.t === 'text' && item.children.at(-1)?.text === resultText, false);
    // Thinking child survives even when trailing duplicate assistant text is popped
    assert.equal(item.children.some((c) => c.t === 'thinking' && c.text === '内部思考步骤'), true);

    // Oversized tool output <= 8KB (+ ellipsis newline)
    const bigTool = item.children.find((c) => c.t === 'tool' && c.path === '/repo/file-89.js');
    assert.ok(bigTool && bigTool.output.length <= 8 * 1024 + 4);
    // Oversized terminal output <= 8KB and keeps tail
    const bigTerm = item.children.find((c) => c.t === 'terminal');
    assert.ok(bigTerm && bigTerm.output.length <= 8 * 1024 + 4);
    assert.equal(bigTerm.output.endsWith('END_MARK'), true);
    // Oversized diff capped to 200 lines and 512 chars/line (+ ellipsis)
    const bigDiff = item.children.find((c) => c.t === 'diff');
    assert.ok(bigDiff && bigDiff.lines.length === 200);
    assert.ok(bigDiff.lines[0][2].length <= 513);
  });

  it('upgrades swarm(add)/agentRef in-place, appends compacted-out subagents before live, keeps swarm tools folded, and produces stable linkDigest', async () => {
    const sb = await import(pathToFileURL(join(PKG_DIR, 'session-bridge.mjs')).href);
    const lp = await import(pathToFileURL(join(PKG_DIR, 'link-peer.mjs')).href);

    const subA = sb.buildAgentItemFromSubagent({
      id: 'sub-a',
      name: 'adapter',
      description: '@adapter',
      agentType: 'Swarm Worker',
      status: 'succeeded',
      startedAtMs: 1_780_000_001_000,
      updatedAtMs: 1_780_000_011_000,
      result: 'adapter done',
      background: true,
      steps: [{ step: { case: 'viewFile', value: { path: '/repo/lib/native-client.js' } } }],
    });
    const subB = sb.buildAgentItemFromSubagent({
      id: 'sub-b',
      name: 'bridge',
      description: '@bridge',
      agentType: 'Swarm Worker',
      status: 'succeeded',
      startedAtMs: 1_780_000_002_000,
      updatedAtMs: 1_780_000_022_000,
      result: 'bridge done',
      background: true,
      steps: [{ step: { case: 'viewFile', value: { path: '/repo/packages/mobile-link/session-bridge.mjs' } } }],
    });

    const mainSteps = [
      { step: { case: 'userInput', value: { text: '启动蜂群执行任务' } } },
      // In-place match via swarm(add) + agentRef
      {
        step: {
          case: 'generic',
          value: {
            name: 'swarm',
            args: { action: 'add', name: 'adapter', brief: '实现底层接口' },
            agentRef: { conversationId: 'sub-a', title: 'Swarm Worker (adapter)' },
          },
        },
      },
      // Coordination tools must stay folded as kind: 'other'
      { step: { case: 'generic', value: { name: 'swarm_wait', args: { since: 10 } } } },
      { step: { case: 'generic', value: { name: 'read_board', args: { since: 10 } } } },
      { step: { case: 'generic', value: { name: 'post_message', args: { text: '@adapter 开始' } } } },
      { step: { case: 'generic', value: { name: 'swarm', args: { action: 'status' } } } },
      // Notice sub-b has no swarm(add) step (simulating /compact trimming earlier dispatch)
      { step: { case: 'plannerResponse', value: { response: '等待汇总' } } },
    ];

    const items1 = sb.stepsToChatItems(mainSteps, {
      live: true,
      liveStatus: { label: 'Working…' },
      subagents: [subB, subA], // reversed input order -> must sort deterministically
    });
    const items2 = sb.stepsToChatItems(mainSteps, {
      live: true,
      liveStatus: { label: 'Working…' },
      subagents: [subA, subB],
    });

    // sub-a upgraded in-place at index 1
    assert.equal(items1[1].t, 'agent');
    assert.equal(items1[1].id, 'sub-a');
    assert.equal(items1[1].children.length, 1);

    // Coordination tools folded as tool(kind:'other')
    const foldedTools = items1.filter((it) => it.t === 'tool');
    assert.deepEqual(
      foldedTools.map((t) => [t.tool, t.kind]),
      [
        ['swarm_wait', 'other'],
        ['read_board', 'other'],
        ['post_message', 'other'],
        ['swarm', 'other'],
      ],
    );

    // Compacted-out sub-b appended right before live
    assert.equal(items1.at(-1).t, 'live');
    assert.equal(items1.at(-2).t, 'agent');
    assert.equal(items1.at(-2).id, 'sub-b');

    // No duplicate agent IDs & deterministic linkDigest
    const agentIds = items1.filter((it) => it.t === 'agent').map((it) => it.id);
    assert.deepEqual(agentIds, ['sub-a', 'sub-b']);
    assert.deepEqual(items1.map(lp.linkDigest), items2.map(lp.linkDigest));
  });

  it('hoists out-of-window subagent cards to tail on windowed open and prevents duplicates across earlier()', async () => {
    const sb = await import(pathToFileURL(join(PKG_DIR, 'session-bridge.mjs')).href);

    const earlySubId = 'sub-early-1';
    const steps = [
      { stepIndex: 0, step: { case: 'userInput', value: { text: '启动早期蜂群任务' } } },
      {
        stepIndex: 1,
        step: {
          case: 'generic',
          value: {
            name: 'swarm',
            args: { action: 'add', name: 'adapter', brief: '早期任务' },
            agentRef: { conversationId: earlySubId, title: '@adapter' },
          },
        },
      },
      ...Array.from({ length: 14 }, (_, i) => ({
        stepIndex: i + 2,
        step: { case: 'plannerResponse', value: { response: `进度播报 #${i + 1}` } },
      })),
    ];

    const mockAdapter = {
      mobileListWorkspace: async () => ({
        projects: [{ id: 'p-win', name: 'agy-max', localPath: '/repo/agy-max' }],
        conversations: [{ id: 'c-win', projectId: 'p-win', title: 'Swarm Window Test', status: 'idle', updatedAtMs: 1_780_000_050_000 }],
      }),
      mobileReadSession: async () => ({
        ok: true,
        status: 'idle',
        live: { running: false, status: 'idle' },
        steps,
        subagents: [{ id: earlySubId, status: 'done', stepCount: 3 }],
        tasks: [],
      }),
      mobileReadSubagents: async () => ({
        ok: true,
        subagents: [{
          id: earlySubId,
          name: 'adapter',
          description: '@adapter',
          agentType: 'Swarm Worker',
          status: 'succeeded',
          background: true,
          startedAtMs: 1_780_000_000_000,
          updatedAtMs: 1_780_000_010_000,
          stepCount: 3,
          result: '早期子代理已完成',
          steps: [{ step: { case: 'viewFile', value: { path: '/repo/a.js' } } }],
        }],
      }),
    };

    const fakePeer = {
      remote: 'phone-window-hoist',
      emit: async () => {},
      onEvent: () => () => {},
      onClose: () => () => {},
    };

    const bridge = sb.createSessionBridge({
      ctx: {
        hubWindows: {
          list: () => [{ targetId: 'win-h', open: true, connected: true }],
          evalIn: async (_tid, expr) => new Function('globalThis', `return (${expr});`)({ __agyNativeAdapter: mockAdapter }),
        },
      },
      statePollMs: 0,
      sessionPollMs: 5000,
    });
    bridge.attachPeer(fakePeer, { acks: false });

    try {
      await bridge.handleRpc(fakePeer, 'state', {});
      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-win', window: 6 });
      assert.equal(opened.earlier, true);
      // Hoisted card must be visible immediately on initial windowed open
      const openedAgents = opened.items.filter((it) => it.t === 'agent');
      assert.equal(openedAgents.length, 1);
      assert.equal(openedAgents[0].id, earlySubId);

      // Page back to the very beginning: original swarm(add) site must NOT duplicate the hoisted AgentItem
      const prev = await bridge.handleRpc(fakePeer, 'earlier', { session: 'c-win', count: 50 });
      assert.equal(prev.earlier, false);
      const earlierAgents = prev.items.filter((it) => it.t === 'agent' && it.id === earlySubId);
      assert.equal(earlierAgents.length, 0, 'hoisted subagent must not appear twice after paging earlier()');
      // Combined feed contains exactly one AgentItem for earlySubId
      const combined = [...prev.items, ...opened.items];
      assert.equal(combined.filter((it) => it.t === 'agent' && it.id === earlySubId).length, 1);
    } finally {
      bridge.dispose();
    }
  });

  it('reuses cached children on knownVersions unchanged=true and aligns LinkTask.toolUseId === AgentItem.id', async () => {
    const sb = await import(pathToFileURL(join(PKG_DIR, 'session-bridge.mjs')).href);

    const readSubCalls = [];
    const mockAdapter = {
      mobileListWorkspace: async () => ({
        projects: [{ id: 'p-kv', name: 'agy-max', localPath: '/repo/agy-max' }],
        conversations: [{ id: 'c-kv', projectId: 'p-kv', title: 'KV Cache Test', status: 'idle', updatedAtMs: 1_780_000_050_000 }],
      }),
      mobileReadSession: async () => ({
        ok: true,
        status: 'idle',
        live: { running: false, status: 'idle' },
        steps: [{ stepIndex: 0, step: { case: 'userInput', value: { text: '检查子代理缓存' } } }],
        subagents: [{ id: 'sub-kv-1', status: 'done', stepCount: 5 }],
        tasks: [{ id: 'sub-kv-1', kind: 'agent', description: '@bridge', status: 'succeeded', startedAt: 1_780_000_000_000, toolUseId: 'sub-kv-1' }],
      }),
      mobileReadSubagents: async (_cid, opts) => {
        readSubCalls.push(opts);
        const known = opts?.knownVersions?.['sub-kv-1'];
        if (known && known.stepCount === 5 && known.updatedAtMs === 1_780_000_030_000 && known.status === 'succeeded') {
          return {
            ok: true,
            subagents: [{
              id: 'sub-kv-1',
              name: 'bridge',
              description: '@bridge',
              agentType: 'Swarm Worker',
              status: 'succeeded',
              background: true,
              startedAtMs: 1_780_000_000_000,
              updatedAtMs: 1_780_000_030_000,
              durationMs: 30_000,
              stepCount: 5,
              result: 'cached result',
              unchanged: true,
            }],
          };
        }
        return {
          ok: true,
          subagents: [{
            id: 'sub-kv-1',
            name: 'bridge',
            description: '@bridge',
            agentType: 'Swarm Worker',
            status: 'succeeded',
            background: true,
            startedAtMs: 1_780_000_000_000,
            updatedAtMs: 1_780_000_030_000,
            durationMs: 30_000,
            stepCount: 5,
            result: 'cached result',
            unchanged: false,
            steps: [{ step: { case: 'viewFile', value: { path: '/repo/session-bridge.mjs' } } }],
          }],
        };
      },
    };

    const emitted = [];
    const fakePeer = {
      remote: 'phone-kv',
      emit: async (ev, p) => { emitted.push({ ev, p }); },
      onEvent: () => () => {},
      onClose: () => () => {},
    };

    const bridge = sb.createSessionBridge({
      ctx: {
        hubWindows: {
          list: () => [{ targetId: 'win-kv', open: true, connected: true }],
          evalIn: async (_tid, expr) => new Function('globalThis', `return (${expr});`)({ __agyNativeAdapter: mockAdapter }),
        },
      },
      statePollMs: 0,
      sessionPollMs: 30,
      subagentIdlePollMs: 40,
      subagentActivePollMs: 30,
    });
    bridge.attachPeer(fakePeer, { acks: false });

    try {
      await bridge.handleRpc(fakePeer, 'state', {});
      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-kv' });
      const card = opened.items.find((it) => it.t === 'agent' && it.id === 'sub-kv-1');
      assert.ok(card);
      assert.equal(card.children.length, 1);
      // Completed subagents are excluded from top tasks bar (only running tasks appear); verified running alignment in #68 test
      assert.equal(opened.tasks, undefined);

      // Wait for at least one subsequent poll to exercise knownVersions skip
      const deadline = Date.now() + 1200;
      while (readSubCalls.length < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.ok(readSubCalls.length >= 2, 'expected second subagent poll');
      assert.deepEqual(readSubCalls[1].knownVersions['sub-kv-1'], {
        stepCount: 5,
        updatedAtMs: 1_780_000_030_000,
        status: 'succeeded',
      });
      // Unchanged skip must NOT emit redundant session updates
      assert.equal(emitted.filter((e) => e.ev === 'session').length, 0);

      // Re-open still serves cached children intact
      const reopened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-kv' });
      const card2 = reopened.items.find((it) => it.t === 'agent' && it.id === 'sub-kv-1');
      assert.equal(card2.children.length, 1);
      assert.equal(card2.children[0].path, '/repo/session-bridge.mjs');
    } finally {
      bridge.dispose();
    }
  });

  it('#68 coexistence: main session stays IDLE & directly sendable while swarm workers run and stream updates in background', async () => {
    const sb = await import(pathToFileURL(join(PKG_DIR, 'session-bridge.mjs')).href);

    let workerRunning = true;
    const sendCalls = [];
    const cancelCalls = [];

    const mockAdapter = {
      mobileListWorkspace: async () => ({
        projects: [{ id: 'p-68', name: 'agy-max', localPath: '/repo/agy-max' }],
        conversations: [{
          id: 'c-68',
          projectId: 'p-68',
          title: 'Swarm Coexist Main',
          status: 'idle',
          running: false,
          hasBackgroundActivity: workerRunning,
          updatedAtMs: 1_780_000_060_000,
        }],
      }),
      mobileReadSession: async () => ({
        ok: true,
        status: 'idle',
        live: { running: false, status: 'idle', hasBackgroundActivity: workerRunning },
        steps: [
          { stepIndex: 0, step: { case: 'userInput', value: { text: '启动蜂群并行开发' } } },
          { stepIndex: 1, step: { case: 'generic', value: { name: 'swarm_wait', args: { since: 66 } } } },
        ],
        subagents: [
          { id: 'w-run', status: workerRunning ? 'running' : 'done', stepCount: workerRunning ? 3 : 6 },
          { id: 'w-wait', status: 'done', stepCount: 4 },
        ],
        tasks: [],
      }),
      mobileReadSubagents: async () => ({
        ok: true,
        subagents: [
          {
            id: 'w-run',
            name: 'adapter',
            description: '@adapter',
            agentType: 'Swarm Worker',
            status: workerRunning ? 'running' : 'succeeded',
            background: true,
            startedAtMs: 1_780_000_000_000,
            updatedAtMs: workerRunning ? 1_780_000_010_000 : 1_780_000_025_000,
            durationMs: workerRunning ? 10_000 : 25_000,
            stepCount: workerRunning ? 3 : 6,
            activity: workerRunning ? 'Editing native-client.js' : 'Ran npm test',
            result: workerRunning ? '' : '@coordinator [done] adapter finished',
            steps: workerRunning
              ? [{ step: { case: 'viewFile', value: { path: '/repo/lib/native-client.js' } } }]
              : [
                  { step: { case: 'viewFile', value: { path: '/repo/lib/native-client.js' } } },
                  { step: { case: 'runCommand', value: { commandLine: 'node --test', output: 'pass 168', exitCode: 0 } } },
                ],
          },
          {
            id: 'w-wait',
            name: 'monitor',
            description: '@monitor',
            agentType: 'Swarm Worker',
            status: 'waiting',
            background: true,
            startedAtMs: 1_780_000_000_500,
            updatedAtMs: 1_780_000_005_500,
            durationMs: 5_000,
            stepCount: 4,
            steps: [],
          },
        ],
      }),
      mobileSendMessage: async (cid, payload) => {
        sendCalls.push({ cid, payload });
        return { ok: true, cascadeId: cid };
      },
      petCancelConversation: async (cid) => {
        cancelCalls.push(cid);
        return { ok: true };
      },
    };

    const emitted = [];
    const fakePeer = {
      remote: 'phone-coexist-68',
      emit: async (ev, p) => { emitted.push({ ev, p }); },
      onEvent: () => () => {},
      onClose: () => () => {},
    };

    const bridge = sb.createSessionBridge({
      ctx: {
        hubWindows: {
          list: () => [{ targetId: 'win-68', open: true, connected: true }],
          evalIn: async (_tid, expr) => new Function('globalThis', `return (${expr});`)({ __agyNativeAdapter: mockAdapter }),
        },
      },
      statePollMs: 0,
      sessionPollMs: 30,
      subagentActivePollMs: 40,
      subagentIdlePollMs: 5000,
    });
    bridge.attachPeer(fakePeer, { acks: false });

    try {
      const state = await bridge.handleRpc(fakePeer, 'state', {});
      assert.equal(state.sessions[0].status, 'idle', 'main session in state must stay idle while swarm workers run');

      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-68' });
      assert.equal(opened.live, false, 'main LinkSessionUpdate.live must stay false while parked on swarm_wait');
      assert.equal(opened.items.some((it) => it.t === 'live'), false, 'must not append fake main live spinner');

      const runCard = opened.items.find((it) => it.t === 'agent' && it.id === 'w-run');
      const waitCard = opened.items.find((it) => it.t === 'agent' && it.id === 'w-wait');
      assert.equal(runCard?.status, 'running');
      assert.equal('duration' in runCard, false);
      assert.equal(waitCard?.status, 'succeeded', 'waiting monitor must not spin as running');

      // Top background task bar exposes running worker linked via toolUseId === AgentItem.id
      const runTask = opened.tasks.find((t) => t.id === 'w-run');
      assert.ok(runTask);
      assert.equal(runTask.kind, 'agent');
      assert.equal(runTask.status, 'running');
      assert.equal(runTask.toolUseId, 'w-run');

      // User can chat directly with main coordinator (now: false) without interrupting anything
      await bridge.handleRpc(fakePeer, 'send', { session: 'c-68', text: '进度如何？', id: 'msg-coexist-1' });
      assert.equal(sendCalls.length, 1);
      assert.equal(sendCalls[0].payload.text, '进度如何？');
      assert.equal(sendCalls[0].payload.now, false);
      assert.equal(cancelCalls.length, 0);

      // Even while main session stays live=false, background worker completion must push a session update
      workerRunning = false;
      const deadline = Date.now() + 1500;
      while (
        !emitted.some((e) => e.ev === 'session' && Array.isArray(e.p?.items) && e.p.items.some((it) => it.t === 'agent' && it.id === 'w-run' && it.status === 'succeeded'))
        && Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const doneEv = emitted.find(
        (e) => e.ev === 'session' && Array.isArray(e.p?.items) && e.p.items.some((it) => it.t === 'agent' && it.id === 'w-run' && it.status === 'succeeded'),
      );
      assert.ok(doneEv, 'follow poll must push subagent completion even when main session live === false');
      assert.notEqual(doneEv.p.live, true, 'delta session push must never flip live to true while main session is idle');
      const finishedCard = doneEv.p.items.find((it) => it.t === 'agent' && it.id === 'w-run');
      assert.equal(finishedCard.duration, 25_000);
      assert.equal(finishedCard.result, '@coordinator [done] adapter finished');
      assert.equal(finishedCard.children.length, 2);
    } finally {
      bridge.dispose();
    }
  });

  it('collected mobile-link API 3 bundle contains latest subagent card support with zero prohibited markers', async () => {
    const { collectModuleBundle } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-bundle.mjs')).href);
    const pkgVersion = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;
    const bundle = collectModuleBundle(PKG_DIR, pkgVersion, { repoRoot: REPO_ROOT });
    const bridgeEntry = bundle.files.find((f) => f.path === 'session-bridge.mjs');
    assert.ok(bridgeEntry, 'plugin bundle must contain session-bridge.mjs');
    const bridgeFile = Buffer.from(bridgeEntry.data, 'base64').toString('utf8');
    assert.match(bridgeFile, /export function buildAgentItemFromSubagent/);
    assert.match(bridgeFile, /mobileReadSubagents/);
    assert.match(bridgeFile, /hoistToTailIds/);
    assert.equal(bridgeFile.includes('\u00b7'), false, 'session-bridge.mjs must contain zero U+00B7');
    assert.equal(bridgeFile.includes('47100'), false, 'session-bridge.mjs must not reference legacy 47100');
  });
});

// ---------------------------------------------------------------------------
// #82 发版前收官改造全量回归（路线 1 零 npm 直连下载 + 4 P0 + 10 P1 + 2 手机体验）
// ---------------------------------------------------------------------------
describe('mobile-link #82 release-readiness & Route-1 zero-npm suite', () => {
  function makeUstarTarGz(entries) {
    const blocks = [];
    for (const ent of entries) {
      const hdr = Buffer.alloc(512, 0);
      const content = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(String(ent.data ?? ''), 'utf8');
      const typeflag = ent.typeflag || '0';
      Buffer.from(ent.name, 'utf8').copy(hdr, 0, 0, 100);
      Buffer.from(String(ent.mode || '0000644').padStart(7, '0') + '\0', 'ascii').copy(hdr, 100);
      Buffer.from('0000000\0', 'ascii').copy(hdr, 108);
      Buffer.from('0000000\0', 'ascii').copy(hdr, 116);
      const sizeVal = (typeflag === '0' || typeflag === '\0') ? content.length : 0;
      Buffer.from(sizeVal.toString(8).padStart(11, '0') + '\0', 'ascii').copy(hdr, 124);
      Buffer.from('00000000000\0', 'ascii').copy(hdr, 136);
      hdr.fill(0x20, 148, 156);
      hdr[156] = typeflag.charCodeAt(0);
      if (ent.linkname) Buffer.from(ent.linkname, 'utf8').copy(hdr, 157, 0, 100);
      Buffer.from('ustar\0', 'ascii').copy(hdr, 257);
      Buffer.from('00', 'ascii').copy(hdr, 263);
      let csum = 0;
      for (let i = 0; i < 512; i++) csum += hdr[i];
      Buffer.from(csum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(hdr, 148);
      blocks.push(hdr);
      if (sizeVal > 0) {
        blocks.push(content);
        const rem = sizeVal % 512;
        if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
      }
    }
    blocks.push(Buffer.alloc(1024, 0));
    return gzipSync(Buffer.concat(blocks));
  }

  function sriSha512(buf) {
    return `sha512-${createHash('sha512').update(buf).digest('base64')}`;
  }

  it('[Route 1 / P0-1, P0-3] zero-npm downloader enforces platform preflight, mirror fallback, SHA-512, safe tar unpack, and isolated runtimeDir', async () => {
    const tr = await import('./transport.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'mobile-link-route1-'));
    try {
      // 1. Platform preflight rejects unsupported arch (e.g. Intel Mac darwin-x64) with zero network requests
      assert.equal(tr.getIrohPlatformPackage('darwin', 'x64'), null);
      assert.ok(tr.getIrohPlatformPackage('darwin', 'arm64')?.name.includes('darwin-arm64'));
      assert.ok(tr.getIrohPlatformPackage('win32', 'x64')?.name.includes('win32-x64-msvc'));
      assert.ok(tr.getIrohPlatformPackage('linux', 'x64', { musl: false })?.name.includes('linux-x64-gnu'));
      assert.ok(tr.getIrohPlatformPackage('linux', 'arm64', { musl: true })?.name.includes('linux-arm64-musl'));

      let fetchedOnUnsupported = 0;
      await assert.rejects(
        () => tr.loadIrohModule({
          dataDir: dir,
          autoInstall: true,
          bypassCache: true,
          skipSelfImport: true,
          platform: 'darwin',
          arch: 'x64',
          fetchFn: async () => { fetchedOnUnsupported++; throw new Error('should not fetch'); },
        }),
        (err) => err?.code === 'IROH_PLATFORM_UNSUPPORTED',
      );
      assert.equal(fetchedOnUnsupported, 0, 'unsupported platform must fail before any network request');

      // 2. Safe tar unpacker blocks path traversal, absolute paths, symlinks, and hardlinks
      const extractDest = join(dir, 'tar-test');
      for (const badEntry of [
        { name: 'package/../../evil.txt', data: 'x' },
        { name: '/etc/evil.txt', data: 'x' },
        { name: 'package/link', typeflag: '2', linkname: '/etc/passwd' },
        { name: 'package/hard', typeflag: '1', linkname: 'package/other' },
      ]) {
        const badTgz = makeUstarTarGz([badEntry]);
        assert.throws(() => tr.extractTarGzSafe(badTgz, extractDest, { stripComponents: 1 }));
      }

      // 3. Multi-registry fallback + SHA-512 tamper rejection + isolated runtimeDir install
      const mainTgz = makeUstarTarGz([
        { name: 'package/package.json', data: JSON.stringify({ name: '@number0/iroh', version: '1.2.0', main: 'index.js' }) },
        { name: 'package/index.js', data: 'module.exports = { ok: true, fromRoute1: require("@number0/iroh-darwin-arm64").nativeTag };' },
      ]);
      const platTgz = makeUstarTarGz([
        { name: 'package/package.json', data: JSON.stringify({ name: '@number0/iroh-darwin-arm64', version: '1.2.0', main: 'index.js' }) },
        { name: 'package/index.js', data: 'module.exports = { nativeTag: "arm64-verified" };' },
      ]);
      const customManifest = {
        version: '1.2.0',
        main: { name: '@number0/iroh', version: '1.2.0', tarballPath: '@number0/iroh/-/iroh-1.2.0.tgz', integrity: sriSha512(mainTgz) },
        platforms: {
          'darwin-arm64': { name: '@number0/iroh-darwin-arm64', version: '1.2.0', tarballPath: '@number0/iroh-darwin-arm64/-/iroh-darwin-arm64-1.2.0.tgz', integrity: sriSha512(platTgz) },
        },
      };

      const seenUrls = [];
      const statuses = [];
      const loaded = await tr.loadIrohModule({
        dataDir: dir,
        autoInstall: true,
        bypassCache: true,
        skipSelfImport: true,
        platform: 'darwin',
        arch: 'arm64',
        manifest: customManifest,
        registryUrls: ['https://primary.test', 'https://mirror.test'],
        onStatusChange: (s) => statuses.push(s),
        fetchFn: async (url) => {
          seenUrls.push(url);
          if (url.startsWith('https://primary.test')) {
            // Primary serves 503 for main and tampered bytes for platform -> must fall back to mirror
            if (url.includes('darwin-arm64')) {
              return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('TAMPERED_BYTES') };
            }
            return { ok: false, status: 503, arrayBuffer: async () => Buffer.alloc(0) };
          }
          const body = url.includes('darwin-arm64') ? platTgz : mainTgz;
          return { ok: true, status: 200, arrayBuffer: async () => body };
        },
      });

      assert.equal(loaded.ok, true);
      assert.equal(loaded.fromRoute1, 'arm64-verified');
      assert.deepEqual(statuses, ['installing']);
      assert.equal(seenUrls.some((u) => u.startsWith('https://primary.test')), true);
      assert.equal(seenUrls.some((u) => u.startsWith('https://mirror.test')), true);
      // Installed strictly under module_data/mobile-link/runtime/, NEVER modules/mobile-link/
      assert.equal(existsSync(join(dir, 'module_data', 'mobile-link', 'runtime', 'node_modules', '@number0', 'iroh', 'index.js')), true);
      assert.equal(existsSync(join(dir, 'modules', 'mobile-link', 'node_modules')), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[P0-4 & P1-5] enforces platform-specific worker gating, env scrubbing, and no-null caching', async () => {
    const tr = await import('./transport.mjs');

    // Only darwin Electron uses isolated worker unless forceWorker is explicit
    assert.equal(tr.shouldUseIrohWorker({ platform: 'darwin', isElectron: true }), true);
    assert.equal(tr.shouldUseIrohWorker({ platform: 'win32', isElectron: true }), false);
    assert.equal(tr.shouldUseIrohWorker({ platform: 'linux', isElectron: true }), false);
    assert.equal(tr.shouldUseIrohWorker({ platform: 'darwin', isElectron: false }), false);
    assert.equal(tr.shouldUseIrohWorker({ platform: 'linux', isElectron: false, forceWorker: true }), true);
    assert.equal(tr.shouldUseIrohWorker({ platform: 'darwin', isElectron: true, forceInProcess: true }), false);

    // Env scrubbing strips Electron/Node inspector/npm pollution
    const prev = {
      ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE,
      NODE_OPTIONS: process.env.NODE_OPTIONS,
      VSCODE_INSPECTOR_OPTIONS: process.env.VSCODE_INSPECTOR_OPTIONS,
      ELECTRON_NO_ASAR: process.env.ELECTRON_NO_ASAR,
      npm_config_registry: process.env.npm_config_registry,
    };
    try {
      process.env.ELECTRON_RUN_AS_NODE = '1';
      process.env.NODE_OPTIONS = '--inspect=9229';
      process.env.VSCODE_INSPECTOR_OPTIONS = '{}';
      process.env.ELECTRON_NO_ASAR = '1';
      process.env.npm_config_registry = 'https://bad.invalid';
      const cleaned = tr.buildNonElectronEnv();
      assert.equal('ELECTRON_RUN_AS_NODE' in cleaned, false);
      assert.equal('NODE_OPTIONS' in cleaned, false);
      assert.equal('VSCODE_INSPECTOR_OPTIONS' in cleaned, false);
      assert.equal('ELECTRON_NO_ASAR' in cleaned, false);
      assert.equal('npm_config_registry' in cleaned, false);
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('[P0-1, P0-2] registerModule starts non-blocking, exposes installing + pairingPending, and survives plugin version upgrade without losing runtimeDir', async () => {
    const svc = await import('./service.mjs');
    const { createModuleRegistry } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-registry.mjs')).href);
    const { collectModuleBundle } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-bundle.mjs')).href);
    const { createSettingsStore, DEFAULT_SETTINGS } = await import(pathToFileURL(join(REPO_ROOT, 'lib/settings.mjs')).href);
    const { makeSigner, pluginBundle, release, fakeGithub } = await import(pathToFileURL(join(REPO_ROOT, 'tests/helpers/plugin-fixtures.mjs')).href);
    const pkgVersion = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;

    const dir = mkdtempSync(join(tmpdir(), 'mobile-link-nonblock-'));
    const homeDir = join(dir, 'home');
    const dataDir = join(dir, 'data');
    mkdirSync(dataDir, { recursive: true });
    try {
      // 1. Plugin version upgrade preserves module_data/mobile-link/runtime
      const collected = collectModuleBundle(PKG_DIR, pkgVersion, { repoRoot: REPO_ROOT });
      const fileMap = Object.fromEntries(collected.files.map((f) => [f.path, Buffer.from(f.data, 'base64')]));
      const signer = makeSigner();
      const v1Bytes = pluginBundle(signer, 'mobile-link', pkgVersion, fileMap, { coreApi: 3 });
      const v2Version = '9.9.9';
      const v2Manifest = { ...JSON.parse(fileMap['module.json'].toString('utf8')), version: v2Version };
      const v2Bytes = pluginBundle(signer, 'mobile-link', v2Version, { ...fileMap, 'module.json': JSON.stringify(v2Manifest) }, { coreApi: 3 });
      const ghState = { release: release(signer, [{ id: 'mobile-link', version: pkgVersion, bytes: v1Bytes, coreApi: 3 }], { coreApi: 3 }) };
      const gh = fakeGithub(ghState);

      const settingsStore = createSettingsStore(dataDir);
      const reg = createModuleRegistry({
        home: homeDir, pluginRoot: REPO_ROOT, dataDir, settingsStore, defaultSettings: DEFAULT_SETTINGS, version: pkgVersion,
        pluginsUrl: 'https://github.com/test/agy-max-plugins', fetcher: gh.fetcher, trustedKeys: signer.keys,
      });
      await reg.installModule('mobile-link');
      const runtimeMarker = join(dataDir, 'module_data', 'mobile-link', 'runtime', 'node_modules', '@number0', 'iroh', 'marker.txt');
      mkdirSync(dirname(runtimeMarker), { recursive: true });
      writeFileSync(runtimeMarker, 'keep-across-upgrade');

      ghState.release = release(signer, [{ id: 'mobile-link', version: v2Version, bytes: v2Bytes, coreApi: 3 }], { tag: 'plugins-v2', coreApi: 3 });
      await reg.updateModule('mobile-link');
      assert.equal(existsSync(runtimeMarker), true, 'plugin upgrade must NOT wipe module_data/mobile-link/runtime');

      // 2. Non-blocking startup & async installing + pairingPending
      let releaseInstall;
      let startCalls = 0;
      const fakeTransportFactory = (opts) => {
        const listeners = { change: new Set(), conn: new Set() };
        let status = 'off';
        const info = () => ({
          status,
          error: '',
          errorCode: '',
          id: GOLDEN.desktopPubHex,
          publicKey: GOLDEN.desktopPubB64Url,
          port: status === 'online' ? 47200 : null,
          boundSockets: status === 'online' ? ['0.0.0.0:47200'] : [],
          addrs: status === 'online' ? ['192.168.1.9:47200'] : [],
          lanAddrs: status === 'online' ? ['192.168.1.9:47200'] : [],
          publicAddrs: [],
          relays: [],
          activeRelays: [],
          homeRelays: [],
          relayMode: 'direct',
          direct: true,
          online: status === 'online',
          lanDiscoverySupported: false,
        });
        const emit = () => { for (const fn of listeners.change) fn(info()); };
        return {
          start: async () => {
            startCalls++;
            assert.equal(opts.runtimeDir, join(dataDir, 'module_data', 'mobile-link', 'runtime'));
            status = 'installing';
            opts.onStatusChange?.('installing');
            emit();
            await new Promise((r) => { releaseInstall = r; });
            status = 'online';
            emit();
            return info();
          },
          stop: async () => { status = 'off'; },
          getInfo: info,
          setAdvertState: () => {},
          onConnection: (fn) => { listeners.conn.add(fn); return () => listeners.conn.delete(fn); },
          onChange: (fn) => { listeners.change.add(fn); return () => listeners.change.delete(fn); },
        };
      };

      // Pre-seed mobileLinkEnabled: true so startup immediately triggers background start
      writeFileSync(join(dataDir, 'mobile-link.json'), JSON.stringify({
        version: 1,
        identity: { privateKey: Buffer.from(GOLDEN.desktopSeed).toString('base64') },
        config: { mobileLinkEnabled: true },
        phones: [],
      }));

      const t0 = Date.now();
      const ctrl = await svc.createMobileLinkController({
        ctx: { dataDir, pluginRoot: REPO_ROOT, platform: 'linux', hubWindows: { list: () => [], evalIn: async () => null } },
        deps: { createLinkTransport: fakeTransportFactory, startRpcWaitMs: 30 },
      });
      const initMs = Date.now() - t0;
      assert.ok(initMs < 200, `registerModule/controller init must be non-blocking, took ${initMs}ms`);
      assert.equal(startCalls, 1);

      // Wait briefly for fake transport to enter 'installing'
      await new Promise((r) => setTimeout(r, 15));
      const installingState = ctrl.getState();
      assert.equal(installingState.status, 'installing');
      assert.equal(installingState.lanDiscoverySupported, false);

      // beginPairing returns immediately with pairingPending: true while installing
      const pairWhileInstalling = await ctrl.beginPairing();
      assert.equal(pairWhileInstalling.status, 'installing');
      assert.equal(pairWhileInstalling.pairingPending, true);
      assert.equal(pairWhileInstalling.pairing, null);

      // Finish install -> automatically transitions to online and generates pairing offer
      releaseInstall();
      const deadline = Date.now() + 1000;
      while ((!ctrl.getState().pairing || ctrl.getState().status !== 'online') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      const readyState = ctrl.getState();
      assert.equal(readyState.status, 'online');
      assert.equal(readyState.pairingPending, false);
      assert.match(readyState.pairing?.uri || '', /^baocode:\/\/pair\?d=/);
      await ctrl.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[P1-1] global enabled switch stops mobile-link without mutating config and unrelated settings.changed never writes disk', async () => {
    const svc = await import('./service.mjs');
    const { createHookBus } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/hook-bus.mjs')).href);

    const dir = mkdtempSync(join(tmpdir(), 'mobile-link-p1-1-'));
    try {
      const bus = createHookBus();
      let startCount = 0;
      let stopCount = 0;
      const fakeTransportFactory = () => {
        let status = 'off';
        const info = () => ({
          status, error: '', errorCode: '', id: GOLDEN.desktopPubHex, publicKey: GOLDEN.desktopPubB64Url,
          port: status === 'online' ? 47200 : null, boundSockets: [], addrs: [], lanAddrs: [], publicAddrs: [],
          relays: [], activeRelays: [], homeRelays: [], relayMode: 'direct', direct: true, online: status === 'online',
          lanDiscoverySupported: true,
        });
        return {
          start: async () => { startCount++; status = 'online'; return info(); },
          stop: async () => { stopCount++; status = 'off'; },
          getInfo: info,
          setAdvertState: () => {},
          onConnection: () => () => {},
          onChange: () => () => {},
        };
      };

      const ctrl = await svc.createMobileLinkController({
        bus,
        ctx: { dataDir: dir, pluginRoot: REPO_ROOT, hubWindows: { list: () => [], evalIn: async () => null } },
        deps: { createLinkTransport: fakeTransportFactory, startRpcWaitMs: 50 },
      });

      // Unrelated settings change carrying core `enabled: true` must NOT auto-enable or touch disk
      bus.runSync('settings.changed', { enabled: true, language: 'en', themePalette: 'aurora' });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(ctrl.getState().enabled, false);
      assert.equal(startCount, 0);
      assert.equal(existsSync(join(dir, 'mobile-link.json')), false, 'unrelated settings.changed must not persist mobile-link.json');

      // Enable mobile-link explicitly
      await ctrl.setConfig({ mobileLinkEnabled: true });
      assert.equal(ctrl.getState().status, 'online');
      assert.equal(startCount, 1);

      // Core master switch OFF -> stops transport immediately, preserves mobileLinkEnabled: true
      bus.runSync('settings.changed', { enabled: false, mobileLinkEnabled: true });
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(ctrl.getState().status, 'off');
      assert.equal(ctrl.getState().hostEnabled, false);
      assert.equal(ctrl.getState().enabled, true, 'master switch off must not overwrite user mobileLinkEnabled');
      assert.ok(stopCount >= 1);

      // Core master switch ON -> automatically resumes background transport
      bus.runSync('settings.changed', { enabled: true, mobileLinkEnabled: true });
      const deadline = Date.now() + 1000;
      while (ctrl.getState().status !== 'online' && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(ctrl.getState().status, 'online');
      assert.equal(ctrl.getState().hostEnabled, true);
      assert.equal(startCount, 2);
      await ctrl.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[P1-3] tracks hasSavedData across all mobile-link artifacts, cleans stale tmp dir, and purges cleanly with zero leftovers', async () => {
    const fb = await import('./file-bridge.mjs');
    const { createModuleRegistry } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-registry.mjs')).href);
    const { collectModuleBundle } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-bundle.mjs')).href);
    const { createSettingsStore, DEFAULT_SETTINGS } = await import(pathToFileURL(join(REPO_ROOT, 'lib/settings.mjs')).href);
    const { makeSigner, pluginBundle, release, fakeGithub } = await import(pathToFileURL(join(REPO_ROOT, 'tests/helpers/plugin-fixtures.mjs')).href);
    const pkgVersion = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;

    const dir = mkdtempSync(join(tmpdir(), 'mobile-link-p1-3-'));
    const homeDir = join(dir, 'home');
    const dataDir = join(dir, 'data');
    mkdirSync(dataDir, { recursive: true });
    try {
      const collected = collectModuleBundle(PKG_DIR, pkgVersion, { repoRoot: REPO_ROOT });
      const fileMap = Object.fromEntries(collected.files.map((f) => [f.path, Buffer.from(f.data, 'base64')]));
      const signer = makeSigner();
      const bytes = pluginBundle(signer, 'mobile-link', pkgVersion, fileMap, { coreApi: 3 });
      const gh = fakeGithub({ release: release(signer, [{ id: 'mobile-link', version: pkgVersion, bytes, coreApi: 3 }], { coreApi: 3 }) });

      const settingsStore = createSettingsStore(dataDir);
      const reg = createModuleRegistry({
        home: homeDir, pluginRoot: REPO_ROOT, dataDir, settingsStore, defaultSettings: DEFAULT_SETTINGS, version: pkgVersion,
        pluginsUrl: 'https://github.com/test/agy-max-plugins', fetcher: gh.fetcher, trustedKeys: signer.keys,
      });
      await reg.installModule('mobile-link');

      // Seed all 4 persistent locations
      writeFileSync(join(dataDir, 'mobile-link.json'), '{"version":1}');
      mkdirSync(join(dataDir, 'mobile-uploads', 's1'), { recursive: true });
      writeFileSync(join(dataDir, 'mobile-uploads', 's1', 'img.png'), 'png');
      mkdirSync(join(dataDir, 'mobile-downloads-tmp'), { recursive: true });
      writeFileSync(join(dataDir, 'mobile-downloads-tmp', 'orphan.bin'), 'tmp');
      mkdirSync(join(dataDir, 'module_data', 'mobile-link', 'runtime'), { recursive: true });
      writeFileSync(join(dataDir, 'module_data', 'mobile-link', 'runtime', 'pkg.json'), '{}');

      assert.equal(reg.listModules().find((m) => m.id === 'mobile-link')?.hasSavedData, true);

      // file-bridge startup cleanup removes stale mobile-downloads-tmp without deleting fresh uploads
      const fileBridge = fb.createFileBridge({ ctx: { dataDir } });
      await fileBridge.cleanupStorage();
      assert.equal(existsSync(join(dataDir, 'mobile-downloads-tmp', 'orphan.bin')), false, 'cleanupStorage must remove stale mobile-downloads-tmp');
      assert.equal(existsSync(join(dataDir, 'mobile-uploads', 's1', 'img.png')), true, 'cleanupStorage must preserve recent uploads');
      fileBridge.dispose();

      // Re-create tmp dir to confirm uninstall(purgeData: true) wipes every artifact
      mkdirSync(join(dataDir, 'mobile-downloads-tmp'), { recursive: true });
      writeFileSync(join(dataDir, 'mobile-downloads-tmp', 'leftover.bin'), 'x');
      await reg.uninstallModule('mobile-link', { purgeData: true });

      assert.equal(existsSync(join(dataDir, 'modules', 'mobile-link')), false);
      assert.equal(existsSync(join(dataDir, 'mobile-link.json')), false);
      assert.equal(existsSync(join(dataDir, 'mobile-uploads')), false);
      assert.equal(existsSync(join(dataDir, 'mobile-downloads-tmp')), false);
      assert.equal(existsSync(join(dataDir, 'module_data', 'mobile-link')), false);
      assert.equal(reg.listModules().find((m) => m.id === 'mobile-link')?.hasSavedData, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[P1-7 & P1-9] reports honest relay connecting/online/degraded transitions and aligns Relay URL parsing across all 3 layers', async () => {
    const tr = await import('./transport.mjs');
    const modSettings = await import('./settings.mjs');
    const coreSettings = await import(pathToFileURL(join(REPO_ROOT, 'lib/settings.mjs')).href);

    // Load mobile-link.js in VM to get createMobileLink.normalizeRelayUrl
    const uiCode = readFileSync(join(PKG_DIR, 'mobile-link.js'), 'utf8');
    const vmCtx = vm.createContext({ URL, TextEncoder, Uint8Array, Array, Math, String, Number, Boolean, Object, Set, Map, RegExp, Date, JSON, console, setTimeout, clearTimeout, setInterval, clearInterval });
    vmCtx.globalThis = vmCtx;
    vm.runInContext(uiCode, vmCtx);
    const uiNormalizeRelayUrl = vmCtx.__agyCreateMobileLink.normalizeRelayUrl;
    assert.equal(typeof uiNormalizeRelayUrl, 'function');

    // 1. 3-way Relay URL parity across settings.mjs, lib/settings.mjs, and mobile-link.js
    const relayVectors = [
      'relay-hk1.baocode.dev',
      'https://relay.example.com/',
      'https://relay.example.com:8443/',
      'http://127.0.0.1:3340',
      'http://[::1]:3340/',
      'https://relay.example.com/v1',
      'https://relay.example.com/?a=1',
      'https://relay.example.com/#frag',
      'https://user:pass@relay.example.com',
      'https://bad host.example.com',
      'ftp://relay.example.com',
      '',
    ];
    const unregRelaySettings = coreSettings.registerPluginSettings(modSettings.PLUGIN_SETTINGS);
    try {
      for (const raw of relayVectors) {
        const a = modSettings.parseRelayUrl(raw);
        const normCore = coreSettings.normalizeSettings({ mobileLinkRelays: [raw] }).mobileLinkRelays;
        const b = a === null
          ? (normCore.length === 1 && normCore[0] === modSettings.MOBILE_LINK_META.defaultRelays[0] ? null : normCore[0])
          : normCore[0];
        const cRes = uiNormalizeRelayUrl(raw);
        const c = cRes?.ok ? cRes.url : null;
        assert.equal(b, a, `lib/settings.mjs (PLUGIN_SETTINGS) mismatch on ${JSON.stringify(raw)}: ${b} vs ${a}`);
        assert.equal(c, a, `mobile-link.js mismatch on ${JSON.stringify(raw)}: ${c} vs ${a}`);
      }
    } finally {
      unregRelaySettings();
    }
    assert.equal(modSettings.parseRelayUrl('https://relay.example.com/v1'), null);
    assert.equal(modSettings.parseRelayUrl('http://127.0.0.1:3340'), 'http://127.0.0.1:3340');
    assert.equal(modSettings.parseRelayUrl('relay-hk1.baocode.dev'), 'https://relay-hk1.baocode.dev');

    // 2. Honest relay state machine: connecting -> online -> degraded -> online
    let homeRelayCb = null;
    const statusHistory = [];
    const relayTransport = tr.createLinkTransport({
      secretKey: GOLDEN.desktopSeed,
      relayMode: 'custom',
      relays: ['https://relay.offline.test'],
      discoverable: false,
      endpointFactory: async () => ({
        id: () => ({ toBytes: () => Array.from(GOLDEN.desktopPub32) }),
        boundSockets: () => ['0.0.0.0:47255'],
        addr: () => ({ directAddresses: () => [], relayUrl: () => null }),
        watchHomeRelay: (cb) => { homeRelayCb = cb; return { stop: () => {} }; },
        online: () => new Promise(() => {}), // never resolves within 1.5s -> connecting
        acceptNext: () => new Promise(() => {}),
        close: async () => {},
      }),
    });
    relayTransport.onChange((inf) => statusHistory.push(inf.status));

    const infoConnecting = await relayTransport.start();
    assert.equal(infoConnecting.status, 'connecting', 'unreachable relay must report connecting, never online');
    assert.deepEqual(infoConnecting.activeRelays, [], 'unconnected configuredRelays must not pollute activeRelays');
    assert.equal(infoConnecting.online, false);

    homeRelayCb(['https://relay.offline.test']);
    assert.equal(relayTransport.getInfo().status, 'online');
    assert.deepEqual(relayTransport.getInfo().activeRelays, ['https://relay.offline.test']);

    homeRelayCb([]);
    assert.equal(relayTransport.getInfo().status, 'degraded');
    assert.deepEqual(relayTransport.getInfo().activeRelays, []);

    homeRelayCb(['https://relay.offline.test']);
    assert.equal(relayTransport.getInfo().status, 'online');
    await relayTransport.stop();
  });

  it('[Mobile UX #1 & #2] filters Stop hook envelopes without harming user questions and limits tasks bar to running only while keeping command output readable', async () => {
    const sb = await import('./session-bridge.mjs');

    // 1. Stop hook envelope filtering
    const items = sb.stepsToChatItems([
      { step: { case: 'userInput', value: { text: 'Stop hook blocked termination: [board] new messages arrived; read_board before waiting again' } } },
      { step: { case: 'systemMessage', value: { message: 'Stop hook blocked termination: please wait for worker' } } },
      { step: { case: 'notice', value: { kind: 'info', text: 'SubagentStop hook blocked termination: pending output' } } },
      // Normal user question mentioning Stop hook must be preserved!
      { step: { case: 'userInput', value: { text: '帮我排查一下 Stop hook 为什么在我本地没有触发？' } } },
      { step: { case: 'plannerResponse', value: { response: '好的，我来帮你检查 hooks.json。' } } },
    ], { includeLive: false });

    assert.equal(items.length, 2);
    assert.equal(items[0].t, 'user');
    assert.match(items[0].text, /Stop hook/);
    assert.equal(items[1].t, 'text');

    // 2. Top tasks bar exposes running tasks only, while historical completed command output remains readable via output RPC
    const mockAdapter = {
      mobileListWorkspace: async () => ({
        projects: [{ id: 'p-ux', name: 'agy-max', localPath: '/repo/agy-max' }],
        conversations: [{ id: 'c-ux', projectId: 'p-ux', title: 'UX Tasks', status: 'idle', updatedAtMs: 1_780_000_000_000 }],
      }),
      mobileReadSession: async () => ({
        ok: true,
        status: 'idle',
        live: { running: false, status: 'idle' },
        steps: [
          { stepIndex: 0, step: { case: 'runCommand', value: { commandId: 'cmd-done', commandLine: 'npm test', output: 'ALL 183 PASSED', exitCode: 0 } } },
          { stepIndex: 1, step: { case: 'runCommand', value: { commandId: 'cmd-run', commandLine: 'npm run dev', output: 'listening...', running: true, status: 'running' } } },
        ],
        tasks: [
          { id: 'cmd-done', kind: 'command', description: 'npm test', status: 'succeeded', startedAt: 1_780_000_000_000, output: true },
          { id: 'cmd-run', kind: 'command', description: 'npm run dev', status: 'running', startedAt: 1_780_000_005_000, output: true },
          { id: 'sub-done', kind: 'agent', description: '@bridge', status: 'succeeded', startedAt: 1_780_000_001_000, toolUseId: 'sub-done' },
        ],
      }),
      mobileReadTaskOutput: async (_cid, taskId) => {
        if (taskId === 'cmd-done') return { ok: true, text: 'ALL 183 PASSED', offset: 14 };
        return { ok: false, notFound: true };
      },
    };
    const fakePeer = { remote: 'phone-ux', emit: async () => {}, onEvent: () => () => {}, onClose: () => () => {} };
    const bridge = sb.createSessionBridge({
      ctx: {
        hubWindows: {
          list: () => [{ targetId: 'win-ux', open: true, connected: true }],
          evalIn: async (_tid, expr) => new Function('globalThis', `return (${expr});`)({ __agyNativeAdapter: mockAdapter }),
        },
      },
      statePollMs: 0,
      sessionPollMs: 5000,
    });
    bridge.attachPeer(fakePeer, { acks: false });
    try {
      await bridge.handleRpc(fakePeer, 'state', {});
      const opened = await bridge.handleRpc(fakePeer, 'open', { session: 'c-ux' });
      assert.equal(opened.tasks.length, 1, 'top tasks bar must keep running tasks only');
      assert.equal(opened.tasks[0].id, 'cmd-run');
      assert.equal(opened.tasks[0].status, 'running');

      // Completed command output still readable for "View in terminal"
      const histOut = await bridge.handleRpc(fakePeer, 'output', { session: 'c-ux', task: 'cmd-done' });
      assert.equal(histOut.text, 'ALL 183 PASSED');
    } finally {
      bridge.dispose();
    }
  });

  it('[UI #82 & Release Hygiene] renders installing/errorCode/mDNS states across 3 locales, registers API 3 controller, removes top-level @number0/iroh, and validates collected bundle hygiene', async () => {
    // 1. Top-level package.json & package-lock.json have zero @number0/iroh
    const topPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.equal('@number0/iroh' in (topPkg.dependencies || {}), false);
    assert.equal('@number0/iroh' in (topPkg.optionalDependencies || {}), false);
    assert.equal(readFileSync(join(REPO_ROOT, 'package-lock.json'), 'utf8').includes('@number0/iroh'), false);

    // 2. Collected v1.5.3 plugin bundle includes all 11 source files with zero npm-install/U+00B7/47100
    const { collectModuleBundle } = await import(pathToFileURL(join(REPO_ROOT, 'packages/core/module-bundle.mjs')).href);
    const freshBundle = collectModuleBundle(PKG_DIR, topPkg.version, { repoRoot: REPO_ROOT });
    assert.equal(freshBundle.files.length, 11);
    for (const f of freshBundle.files) {
      const txt = Buffer.from(f.data, 'base64').toString('utf8');
      assert.equal(txt.includes('\u00b7'), false, `${f.path} contains U+00B7`);
      assert.equal(txt.includes('47100'), false, `${f.path} contains 47100`);
      assert.equal(txt.includes('runNpmInstallIroh'), false, `${f.path} contains legacy npm install`);
    }

    // 3. UI registers API 3 window controller on __agyModuleBus and renders states across zh-CN/zh-TW/en
    const uiCode = readFileSync(join(PKG_DIR, 'mobile-link.js'), 'utf8');
    const registeredControllers = [];
    const vmCtx = vm.createContext({
      URL, TextEncoder, Uint8Array, Array, Math, String, Number, Boolean, Object, Set, Map, RegExp, Date, JSON, console, setTimeout, clearTimeout, setInterval, clearInterval,
      __agyModuleBus: { registerController: (modId, spec) => registeredControllers.push({ modId, spec }) },
    });
    vmCtx.globalThis = vmCtx;
    vm.runInContext(uiCode, vmCtx);
    const createMobileLink = vmCtx.__agyCreateMobileLink;
    assert.equal(registeredControllers.length, 1);
    assert.equal(registeredControllers[0].modId, 'mobile-link');
    assert.equal(registeredControllers[0].spec.id, 'main');
    assert.equal(typeof registeredControllers[0].spec.create, 'function');

    const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat() });
    const collectIds = (node, acc = new Set()) => {
      if (!node || typeof node !== 'object') return acc;
      if (Array.isArray(node)) { node.forEach((n) => collectIds(n, acc)); return acc; }
      if (node.props?.['data-testid']) acc.add(node.props['data-testid']);
      if (typeof node.type === 'function') collectIds(node.type({ ...(node.props || {}), children: node.children }), acc);
      else collectIds(node.children, acc);
      return acc;
    };

    const statesToCheck = [
      {
        name: 'installing+pairingPending+nonMac',
        state: { ok: true, enabled: true, status: 'installing', pairingPending: true, lanDiscoverySupported: false, direct: true, relayMode: 'direct', directPort: 47200, fingerprint: GOLDEN.desktopFingerprint, phones: [] },
        expectIds: ['agy-mobile-link-installing-hint', 'agy-mobile-link-pair-pending', 'agy-mobile-link-lan-unsupported-note'],
      },
      {
        name: 'errorCode-install-failed',
        state: { ok: true, enabled: true, status: 'error', errorCode: 'IROH_INSTALL_FAILED', error: 'raw timeout stack', lanDiscoverySupported: true, direct: true, relayMode: 'direct', directPort: 47200, fingerprint: GOLDEN.desktopFingerprint, phones: [] },
        expectIds: ['agy-mobile-link-error-guide', 'agy-mobile-link-retry-btn'],
      },
      {
        name: 'errorCode-platform-unsupported',
        state: { ok: true, enabled: true, status: 'error', errorCode: 'IROH_PLATFORM_UNSUPPORTED', error: 'darwin-x64 unsupported', lanDiscoverySupported: true, direct: true, relayMode: 'direct', directPort: 47200, fingerprint: GOLDEN.desktopFingerprint, phones: [] },
        expectIds: ['agy-mobile-link-error-guide'],
      },
    ];

    for (const lang of ['zh-CN', 'zh-TW', 'en']) {
      for (const tc of statesToCheck) {
        const inst = createMobileLink({
          request: async () => tc.state,
          options: () => ({ language: lang, mobileLinkEnabled: true, mobileLinkDirectPort: 47200 }),
          hasModule: () => true,
        });
        await inst.fetchState();
        const tree = inst.renderSettingsSection({
          h,
          R: {},
          UP: ({ label, rightElement }) => h('div', null, label, rightElement),
          TP: ({ children }) => h('div', null, children),
          settingsSection: (title, body) => h('section', null, title, body),
        });
        const ids = collectIds(tree);
        for (const eid of tc.expectIds) {
          assert.equal(ids.has(eid), true, `${lang}/${tc.name}: expected testId ${eid}`);
        }
        inst.dispose();
      }
    }
  });
});

