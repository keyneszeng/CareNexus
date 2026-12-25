/**
 * 纯 TypeScript 标准 QR Code（ISO/IEC 18004, Byte Mode, ECC Level M, Version 1–6）生成器。
 * 零外部依赖、离线可用，生成的二维码可被微信/手机相机直接扫描识别。
 */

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

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Version 1–6, ECC Level M: [totalDataCodewords, ecPerBlock, numBlocks, alignmentCenters]
const VERSION_TABLE: Array<{
  ver: number;
  dataBytes: number;
  ecPerBlock: number;
  blocks: number;
  align: number[];
}> = [
  { ver: 1, dataBytes: 16, ecPerBlock: 10, blocks: 1, align: [] },
  { ver: 2, dataBytes: 28, ecPerBlock: 16, blocks: 1, align: [6, 18] },
  { ver: 3, dataBytes: 44, ecPerBlock: 26, blocks: 1, align: [6, 22] },
  { ver: 4, dataBytes: 64, ecPerBlock: 18, blocks: 2, align: [6, 26] },
  { ver: 5, dataBytes: 86, ecPerBlock: 24, blocks: 2, align: [6, 30] },
  { ver: 6, dataBytes: 108, ecPerBlock: 16, blocks: 4, align: [6, 34] }
];

// Format info bits for ECC M (00) + mask 0..7 (precomputed BCH(15,5) ^ 0x5412)
const FORMAT_INFO_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_TABLE.find(v => bytes.length + 2 <= v.dataBytes) || VERSION_TABLE[VERSION_TABLE.length - 1];
  const payload = bytes.slice(0, spec.dataBytes - 2);
  const size = 17 + 4 * spec.ver;

  // 1. Build bit stream (Byte mode 0100 + 8-bit length + payload + terminator + pad)
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (let i = 0; i < payload.length; i++) pushBits(payload[i], 8);
  const maxBits = spec.dataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  let padIdx = 0;
  const pads = [0xec, 0x11];
  while (bits.length < maxBits) {
    pushBits(pads[padIdx % 2], 8);
    padIdx++;
  }

  const dataCodewords = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < spec.dataBytes; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    dataCodewords[i] = b;
  }

  // 2. Split into RS blocks & interleave
  const blockLen = Math.floor(spec.dataBytes / spec.blocks);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.blocks; b++) {
    const blk = dataCodewords.slice(offset, offset + blockLen);
    offset += blockLen;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ecPerBlock));
  }
  const finalBytes: number[] = [];
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < spec.blocks; b++) finalBytes.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) finalBytes.push(ecBlocks[b][i]);
  }

  // 3. Matrix & function patterns
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark;
      isFunc[r][c] = true;
    }
  };

  const drawFinder = (tr: number, tc: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = true;
      isFunc[i][8] = true;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8][i] = true;
    isFunc[i][8] = true;
  }
  setFunc(size - 8, 8, true);

  // 4. Place data bits in zigzag
  let bitIdx = 0;
  const totalBits = finalBytes.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((finalBytes[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
        }
        modules[r][c] = dark;
        bitIdx++;
      }
    }
  }

  // 5. Apply mask 0 (i+j)%2==0 and write format info
  const maskId = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunc[r][c] && (r + c) % 2 === 0) {
        modules[r][c] = !modules[r][c];
      }
    }
  }

  const fmtBits = FORMAT_INFO_M[maskId];
  for (let i = 0; i <= 5; i++) modules[8][i] = ((fmtBits >>> i) & 1) === 1;
  modules[8][7] = ((fmtBits >>> 6) & 1) === 1;
  modules[8][8] = ((fmtBits >>> 7) & 1) === 1;
  modules[7][8] = ((fmtBits >>> 8) & 1) === 1;
  for (let i = 9; i < 15; i++) modules[14 - i][8] = ((fmtBits >>> i) & 1) === 1;
  for (let i = 0; i < 8; i++) modules[size - 1 - i][8] = ((fmtBits >>> i) & 1) === 1;
  for (let i = 8; i < 15; i++) modules[8][size - 15 + i] = ((fmtBits >>> i) & 1) === 1;

  return modules;
}

export function downloadDoctorQrPng(text: string, doctorName: string, referralCode: string, hospitalName?: string) {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const scale = 8;
  const quiet = 4;
  const qrSize = (n + quiet * 2) * scale;
  const padX = 36;
  const topH = 54;
  const bottomH = 68;
  const w = qrSize + padX * 2;
  const h = qrSize + topH + bottomH;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#0f3a60';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${doctorName} · 医生专属推荐码`, w / 2, 30);

  ctx.fillStyle = '#64748b';
  ctx.font = '12px sans-serif';
  ctx.fillText(hospitalName || 'CareNexus 医院线上商城', w / 2, 48);

  ctx.fillStyle = '#0f172a';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        ctx.fillRect(padX + (c + quiet) * scale, topH + (r + quiet) * scale, scale, scale);
      }
    }
  }

  ctx.fillStyle = '#0284c7';
  ctx.font = 'bold 15px monospace';
  ctx.fillText(`推荐码：${referralCode}`, w / 2, topH + qrSize + 24);

  ctx.fillStyle = '#64748b';
  ctx.font = '11px sans-serif';
  ctx.fillText('微信扫码进入商城 · 首次扫码永久归属', w / 2, topH + qrSize + 46);

  const link = document.createElement('a');
  link.download = `医生推荐二维码_${doctorName}_${referralCode}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
