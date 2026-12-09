// qrSvg.js - Zero-Dependency ISO/IEC 18004 QR Code SVG Generator (Versions 1-6, Error Correction Level L, Byte Mode)

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let g = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(g.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= gfMul(g[j], root);
    }
    g = next;
  }
  return g;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return Array.from(res.slice(data.length));
}

// Version specs for Error Correction Level L (single or 2-block EC)
const VERSION_SPECS_L = [
  { version: 1, size: 21, dataBytes: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, dataBytes: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] }
];

function encodeBytePayload(text) {
  const bytes = Array.from(Buffer.from(String(text || ''), 'utf8'));
  const spec = VERSION_SPECS_L.find(s => bytes.length + 2 <= s.dataBytes);
  if (!spec) {
    throw new Error('QR payload exceeds max Version 6 capacity (134 bytes)');
  }

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  // Mode indicator 0100 (Byte), 8-bit character count for V1-V9
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const totalDataBits = spec.dataBytes * 8;
  const termLen = Math.min(4, totalDataBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataBytes.length < spec.dataBytes) {
    dataBytes.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  const blockSize = Math.floor(spec.dataBytes / spec.blocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = dataBytes.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
  }

  const codewords = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(ecBlocks[b][i]);
  }

  return { spec, codewords };
}

function buildQrMatrix(text) {
  const { spec, codewords } = encodeBytePayload(text);
  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Array(n).fill(null));
  const reserved = Array.from({ length: n }, () => new Array(n).fill(false));

  const setModule = (r, c, val, isFunc = true) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      grid[r][c] = val ? 1 : 0;
      if (isFunc) reserved[r][c] = true;
    }
  };

  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const isBlack = !inBorder && (
          dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        );
        setModule(r, c, isBlack, true);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns (V2-V6 have 1 center at (n-7, n-7))
  if (spec.align.length >= 2) {
    const pos = spec.align[1];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const isBlack = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        setModule(pos + dr, pos + dc, isBlack, true);
      }
    }
  }

  // Dark module & reserve format info areas
  setModule(n - 8, 8, true, true);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][n - 1 - i] = true;
    reserved[n - 1 - i][8] = true;
  }

  // Place data bits (Mask 0: (r + c) % 2 === 0)
  const bitStream = [];
  for (const byte of codewords) {
    for (let b = 7; b >= 0; b--) bitStream.push((byte >> b) & 1);
  }
  let bitIdx = 0;
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = up ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!reserved[r][c]) {
          const dataBit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
          const maskBit = ((r + c) % 2 === 0) ? 1 : 0;
          grid[r][c] = dataBit ^ maskBit;
        }
      }
    }
    up = !up;
  }

  // Format information for ECC Level L (01) + Mask 0 (000) -> 15-bit BCH + mask 101010000010010 = 111011111000100
  const fmtBits = [1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0];
  for (let i = 0; i <= 5; i++) setModule(8, i, fmtBits[i] === 1, true);
  setModule(8, 7, fmtBits[6] === 1, true);
  setModule(8, 8, fmtBits[7] === 1, true);
  setModule(7, 8, fmtBits[8] === 1, true);
  for (let i = 9; i < 15; i++) setModule(14 - i, 8, fmtBits[i] === 1, true);

  for (let i = 0; i < 7; i++) setModule(n - 1 - i, 8, fmtBits[i] === 1, true);
  for (let i = 7; i < 15; i++) setModule(8, n - 15 + i, fmtBits[i] === 1, true);

  return grid;
}

function generateQrSvg(text, title = 'NITI ENTITY Scan to Enquire') {
  const matrix = buildQrMatrix(text);
  const n = matrix.length;
  const quiet = 4;
  const modSize = 6;
  const total = (n + quiet * 2) * modSize;

  let rects = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c] === 1) {
        rects += `<rect x="${(c + quiet) * modSize}" y="${(r + quiet) * modSize}" width="${modSize}" height="${modSize}" fill="#0f172a"/>`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total}" height="${total}" role="img" aria-label="${String(title).replace(/"/g, '&quot;')}">
  <rect width="${total}" height="${total}" fill="#ffffff"/>
  ${rects}
</svg>`;
}

module.exports = { buildQrMatrix, generateQrSvg };
