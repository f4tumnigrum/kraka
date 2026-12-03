export interface QrCode {
  readonly size: number;
  readonly modules: readonly (readonly boolean[])[];
}

type Mode = "numeric" | "alphanumeric" | "byte";

interface Segment {
  readonly mode: Mode;
  readonly length: number;
  readonly bits: readonly number[];
}

const alphanumericChars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

const ecCodewordsPerBlock = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28,
  28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
];

const blockCounts = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26,
  28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];

const modeIndicators: Record<Mode, number> = {
  numeric: 0b0001,
  alphanumeric: 0b0010,
  byte: 0b0100,
};

const countBitWidths: Record<Mode, readonly [number, number, number]> = {
  numeric: [10, 12, 14],
  alphanumeric: [9, 11, 13],
  byte: [8, 16, 16],
};

const formatEcBitsM = 0b00;

const masks: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const gfExp = new Uint8Array(512);
const gfLog = new Uint8Array(256);

for (let i = 0, value = 1; i < 255; i++) {
  gfExp[i] = value;
  gfLog[value] = i;
  value <<= 1;
  if (value & 0x100) value ^= 0x11d;
}
for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255] ?? 0;

function gfMultiply(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return gfExp[(gfLog[a] ?? 0) + (gfLog[b] ?? 0)] ?? 0;
}

function generatorPolynomial(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const root = gfExp[i] ?? 0;
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((coefficient, j) => {
      next[j] = (next[j] ?? 0) ^ coefficient;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMultiply(coefficient, root);
    });
    poly = next;
  }
  return poly;
}

function reedSolomonRemainder(data: readonly number[], degree: number): number[] {
  const generator = generatorPolynomial(degree);
  const remainder = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ (remainder.shift() ?? 0);
    remainder.push(0);
    for (let i = 0; i < degree; i++) {
      remainder[i] = (remainder[i] ?? 0) ^ gfMultiply(generator[i + 1] ?? 0, factor);
    }
  }
  return remainder;
}

function pushBits(bits: number[], value: number, width: number): void {
  for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function chooseMode(text: string): Mode {
  if (/^[0-9]*$/.test(text)) return "numeric";
  if ([...text].every((char) => alphanumericChars.includes(char))) return "alphanumeric";
  return "byte";
}

function makeSegment(text: string): Segment {
  const mode = chooseMode(text);
  const bits: number[] = [];
  if (mode === "numeric") {
    for (let i = 0; i < text.length; i += 3) {
      const group = text.slice(i, i + 3);
      pushBits(bits, Number(group), group.length * 3 + 1);
    }
    return { mode, length: text.length, bits };
  }
  if (mode === "alphanumeric") {
    for (let i = 0; i < text.length; i += 2) {
      const first = alphanumericChars.indexOf(text.charAt(i));
      if (i + 1 < text.length) {
        pushBits(bits, first * 45 + alphanumericChars.indexOf(text.charAt(i + 1)), 11);
      } else {
        pushBits(bits, first, 6);
      }
    }
    return { mode, length: text.length, bits };
  }
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) pushBits(bits, byte, 8);
  return { mode, length: bytes.length, bits };
}

function countBitWidth(mode: Mode, version: number): number {
  const widths = countBitWidths[mode];
  return version < 10 ? widths[0] : version < 27 ? widths[1] : widths[2];
}

function sizeOf(version: number): number {
  return version * 4 + 17;
}

function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignCount = Math.floor(version / 7) + 2;
    result -= (25 * alignCount - 10) * alignCount - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function blockLayout(version: number): { blocks: number; ecLength: number; dataCodewords: number } {
  const blocks = blockCounts[version - 1] ?? 0;
  const ecLength = ecCodewordsPerBlock[version - 1] ?? 0;
  const dataCodewords = Math.floor(rawDataModules(version) / 8) - blocks * ecLength;
  return { blocks, ecLength, dataCodewords };
}

function chooseVersion(segment: Segment): number {
  for (let version = 1; version <= 40; version++) {
    const width = countBitWidth(segment.mode, version);
    const needed = 4 + width + segment.bits.length;
    if (segment.length < 2 ** width && needed <= blockLayout(version).dataCodewords * 8) {
      return version;
    }
  }
  throw new Error("Text is too long for a QR code");
}

function dataCodewords(segment: Segment, version: number): number[] {
  const capacity = blockLayout(version).dataCodewords * 8;
  const bits: number[] = [];
  pushBits(bits, modeIndicators[segment.mode], 4);
  pushBits(bits, segment.length, countBitWidth(segment.mode, version));
  bits.push(...segment.bits);
  pushBits(bits, 0, Math.min(4, capacity - bits.length));
  pushBits(bits, 0, (8 - (bits.length % 8)) % 8);
  const bytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    bytes.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  }
  for (let pad = 0xec; bytes.length < capacity / 8; pad ^= 0xec ^ 0x11) bytes.push(pad);
  return bytes;
}

function interleave(data: readonly number[], version: number): number[] {
  const { blocks, ecLength } = blockLayout(version);
  const rawCodewords = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blocks - (rawCodewords % blocks);
  const shortDataLength = Math.floor(rawCodewords / blocks) - ecLength;
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let i = 0, offset = 0; i < blocks; i++) {
    const length = shortDataLength + (i < shortBlocks ? 0 : 1);
    const block = data.slice(offset, offset + length);
    offset += length;
    dataBlocks.push(block);
    ecBlocks.push(reedSolomonRemainder(block, ecLength));
  }
  const result: number[] = [];
  for (let i = 0; i <= shortDataLength; i++) {
    for (const block of dataBlocks) {
      const value = block[i];
      if (value !== undefined) result.push(value);
    }
  }
  for (let i = 0; i < ecLength; i++) {
    for (const block of ecBlocks) result.push(block[i] ?? 0);
  }
  return result;
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let pos = sizeOf(version) - 7; positions.length < count; pos -= step) {
    positions.splice(1, 0, pos);
  }
  return positions;
}

function bchRemainder(value: number, dataBits: number, generator: number): number {
  const degree = Math.floor(Math.log2(generator));
  let remainder = value << degree;
  for (let bit = dataBits + degree - 1; bit >= degree; bit--) {
    if ((remainder >>> bit) & 1) remainder ^= generator << (bit - degree);
  }
  return remainder;
}

function formatBits(mask: number): number {
  const data = (formatEcBitsM << 3) | mask;
  return ((data << 10) | bchRemainder(data, 5, 0x537)) ^ 0x5412;
}

function versionBits(version: number): number {
  return (version << 12) | bchRemainder(version, 6, 0x1f25);
}

class Grid {
  readonly dark: boolean[];
  readonly reserved: boolean[];

  constructor(readonly size: number) {
    this.dark = new Array<boolean>(size * size).fill(false);
    this.reserved = new Array<boolean>(size * size).fill(false);
  }

  get(x: number, y: number): boolean {
    return this.dark[y * this.size + x] === true;
  }

  isReserved(x: number, y: number): boolean {
    return this.reserved[y * this.size + x] === true;
  }

  setFunction(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.dark[y * this.size + x] = dark;
    this.reserved[y * this.size + x] = true;
  }

  copy(): Grid {
    const grid = new Grid(this.size);
    this.dark.forEach((dark, i) => {
      grid.dark[i] = dark;
      grid.reserved[i] = this.reserved[i] === true;
    });
    return grid;
  }
}

function drawFinder(grid: Grid, centerX: number, centerY: number): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      grid.setFunction(centerX + dx, centerY + dy, distance !== 2 && distance !== 4);
    }
  }
}

function drawAlignment(grid: Grid, centerX: number, centerY: number): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      grid.setFunction(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function drawFormat(grid: Grid, mask: number): void {
  const bits = formatBits(mask);
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  const size = grid.size;
  for (let i = 0; i <= 5; i++) grid.setFunction(8, i, bit(i));
  grid.setFunction(8, 7, bit(6));
  grid.setFunction(8, 8, bit(7));
  grid.setFunction(7, 8, bit(8));
  for (let i = 9; i < 15; i++) grid.setFunction(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) grid.setFunction(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) grid.setFunction(8, size - 15 + i, bit(i));
  grid.setFunction(8, size - 8, true);
}

function drawVersion(grid: Grid, version: number): void {
  if (version < 7) return;
  const bits = versionBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    const along = grid.size - 11 + (i % 3);
    const across = Math.floor(i / 3);
    grid.setFunction(along, across, dark);
    grid.setFunction(across, along, dark);
  }
}

function drawFunctionPatterns(version: number): Grid {
  const grid = new Grid(sizeOf(version));
  const size = grid.size;
  for (let i = 0; i < size; i++) {
    grid.setFunction(6, i, i % 2 === 0);
    grid.setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(grid, 3, 3);
  drawFinder(grid, size - 4, 3);
  drawFinder(grid, 3, size - 4);
  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  positions.forEach((y, row) => {
    positions.forEach((x, column) => {
      const nearFinder =
        (row === 0 && column === 0) ||
        (row === 0 && column === last) ||
        (row === last && column === 0);
      if (!nearFinder) drawAlignment(grid, x, y);
    });
  });
  drawFormat(grid, 0);
  drawVersion(grid, version);
  return grid;
}

function placeCodewords(grid: Grid, codewords: readonly number[]): void {
  const size = grid.size;
  const totalBits = codewords.length * 8;
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (grid.isReserved(x, y) || index >= totalBits) continue;
        const byte = codewords[index >>> 3] ?? 0;
        grid.dark[y * size + x] = ((byte >>> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
  }
}

function applyMask(grid: Grid, mask: number): Grid {
  const masked = grid.copy();
  const predicate = masks[mask] ?? (() => false);
  for (let y = 0; y < grid.size; y++) {
    for (let x = 0; x < grid.size; x++) {
      if (!grid.isReserved(x, y) && predicate(x, y)) {
        masked.dark[y * grid.size + x] = !grid.get(x, y);
      }
    }
  }
  drawFormat(masked, mask);
  return masked;
}

function finderPatternCount(history: readonly number[]): number {
  const at = (i: number) => history[i] ?? 0;
  const n = at(1);
  const core = n > 0 && at(2) === n && at(3) === n * 3 && at(4) === n && at(5) === n;
  return (
    (core && at(0) >= n * 4 && at(6) >= n ? 1 : 0) + (core && at(6) >= n * 4 && at(0) >= n ? 1 : 0)
  );
}

function linePenalty(line: readonly boolean[]): number {
  const history = [0, 0, 0, 0, 0, 0, 0];
  const record = (length: number) => {
    history.pop();
    history.unshift(history[0] === 0 ? length + line.length : length);
  };
  let score = 0;
  let color = false;
  let run = 0;
  for (const dark of line) {
    if (dark === color) {
      run++;
      if (run === 5) score += 3;
      else if (run > 5) score++;
      continue;
    }
    record(run);
    if (!color) score += finderPatternCount(history) * 40;
    color = dark;
    run = 1;
  }
  if (color) {
    record(run);
    run = 0;
  }
  record(run + line.length);
  return score + finderPatternCount(history) * 40;
}

function penalty(grid: Grid): number {
  const size = grid.size;
  let score = 0;
  for (let i = 0; i < size; i++) {
    const row: boolean[] = [];
    const column: boolean[] = [];
    for (let j = 0; j < size; j++) {
      row.push(grid.get(j, i));
      column.push(grid.get(i, j));
    }
    score += linePenalty(row) + linePenalty(column);
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = grid.get(x, y);
      if (
        color === grid.get(x + 1, y) &&
        color === grid.get(x, y + 1) &&
        color === grid.get(x + 1, y + 1)
      ) {
        score += 3;
      }
    }
  }
  const dark = grid.dark.filter(Boolean).length;
  const total = size * size;
  return score + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
}

export function encodeQr(text: string): QrCode {
  const segment = makeSegment(text);
  const version = chooseVersion(segment);
  const grid = drawFunctionPatterns(version);
  placeCodewords(grid, interleave(dataCodewords(segment, version), version));
  let best = applyMask(grid, 0);
  let bestScore = penalty(best);
  for (let mask = 1; mask < masks.length; mask++) {
    const candidate = applyMask(grid, mask);
    const score = penalty(candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  const modules = Array.from({ length: best.size }, (_, y) =>
    Array.from({ length: best.size }, (_, x) => best.get(x, y)),
  );
  return { size: best.size, modules };
}

export function qrPath(code: QrCode, quiet = 4): string {
  const parts: string[] = [];
  code.modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (row[x]) x++;
      const length = x - start;
      parts.push(`M${start + quiet} ${y + quiet}h${length}v1h-${length}z`);
    }
  });
  return parts.join("");
}
