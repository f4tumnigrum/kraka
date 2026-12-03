import { describe, expect, test } from "bun:test";
import { encodeQr, type QrCode, qrPath } from "./qr";

const helloWorld = [
  "111111100010101111111",
  "100000101110001000001",
  "101110100010101011101",
  "101110100010101011101",
  "101110101011101011101",
  "100000100111001000001",
  "111111101010101111111",
  "000000000000000000000",
  "101010100100100010010",
  "011110001001000010001",
  "000111111101001011000",
  "111101011001110101110",
  "010011110101001110101",
  "000000001010001000101",
  "111111100000100101100",
  "100000100110001101000",
  "101110101100101111111",
  "101110100011010100010",
  "101110101111011101001",
  "100000100001110001011",
  "111111101101011100001",
];

function rows(code: QrCode): string[] {
  return code.modules.map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));
}

function versionOf(code: QrCode): number {
  return (code.size - 17) / 4;
}

function isDark(code: QrCode, x: number, y: number): boolean {
  return code.modules[y]?.[x] === true;
}

function readBits(code: QrCode, cells: readonly (readonly [number, number])[]): number {
  return cells.reduce((bits, [x, y], i) => bits | ((isDark(code, x, y) ? 1 : 0) << i), 0);
}

function formatCellsNearOrigin(): [number, number][] {
  const cells: [number, number][] = [];
  for (let i = 0; i <= 5; i++) cells.push([8, i]);
  cells.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) cells.push([14 - i, 8]);
  return cells;
}

function formatCellsSplit(size: number): [number, number][] {
  const cells: [number, number][] = [];
  for (let i = 0; i < 8; i++) cells.push([size - 1 - i, 8]);
  for (let i = 8; i < 15; i++) cells.push([8, size - 15 + i]);
  return cells;
}

function bchCheck(value: number, totalBits: number, generator: number): number {
  const degree = Math.floor(Math.log2(generator));
  let remainder = value;
  for (let bit = totalBits - 1; bit >= degree; bit--) {
    if ((remainder >>> bit) & 1) remainder ^= generator << (bit - degree);
  }
  return remainder;
}

function hasFinder(code: QrCode, left: number, top: number): boolean {
  for (let dy = 0; dy < 7; dy++) {
    for (let dx = 0; dx < 7; dx++) {
      const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      if (isDark(code, left + dx, top + dy) !== (ring !== 2)) return false;
    }
  }
  return true;
}

describe("encodeQr", () => {
  test("HELLO WORLD matches the reference 1-M matrix", () => {
    const code = encodeQr("HELLO WORLD");
    expect(code.size).toBe(21);
    expect(rows(code)).toEqual(helloWorld);
  });

  test("short numeric text fits version 1", () => {
    expect(versionOf(encodeQr("01234567"))).toBe(1);
  });

  test("a 100 character pairing URL picks version 6", () => {
    const url = `https://example.com/pair#${"x".repeat(75)}`;
    expect(url.length).toBe(100);
    expect(versionOf(encodeQr(url))).toBe(6);
  });

  test("Chinese text is encoded in byte mode", () => {
    expect(versionOf(encodeQr("你好，世界！二维码测试"))).toBe(3);
  });

  test("version 7 and above carry version information", () => {
    const code = encodeQr("x".repeat(300));
    const version = versionOf(code);
    expect(version).toBe(13);
    const topRight: [number, number][] = [];
    const bottomLeft: [number, number][] = [];
    for (let i = 0; i < 18; i++) {
      topRight.push([code.size - 11 + (i % 3), Math.floor(i / 3)]);
      bottomLeft.push([Math.floor(i / 3), code.size - 11 + (i % 3)]);
    }
    const bits = readBits(code, topRight);
    expect(readBits(code, bottomLeft)).toBe(bits);
    expect(bits >>> 12).toBe(version);
    expect(bchCheck(bits, 18, 0x1f25)).toBe(0);
  });

  test("format information reads back as level M with a valid checksum", () => {
    for (const text of ["HELLO WORLD", "01234567", "x".repeat(300), "你好"]) {
      const code = encodeQr(text);
      const near = readBits(code, formatCellsNearOrigin());
      expect(readBits(code, formatCellsSplit(code.size))).toBe(near);
      const format = near ^ 0x5412;
      expect(format >>> 13).toBe(0b00);
      expect(bchCheck(format, 15, 0x537)).toBe(0);
      expect(isDark(code, 8, code.size - 8)).toBe(true);
    }
  });

  test("finder patterns sit in three corners", () => {
    for (const text of ["HELLO WORLD", "x".repeat(300)]) {
      const code = encodeQr(text);
      expect(hasFinder(code, 0, 0)).toBe(true);
      expect(hasFinder(code, code.size - 7, 0)).toBe(true);
      expect(hasFinder(code, 0, code.size - 7)).toBe(true);
      expect(hasFinder(code, code.size - 7, code.size - 7)).toBe(false);
    }
  });

  test("text at the version 40-M limit fits and longer text throws", () => {
    expect(encodeQr("a".repeat(2331)).size).toBe(177);
    expect(encodeQr("9".repeat(5596)).size).toBe(177);
    expect(() => encodeQr("a".repeat(2332))).toThrow();
    expect(() => encodeQr("9".repeat(5597))).toThrow();
  });
});

describe("qrPath", () => {
  test("merges horizontal dark runs and offsets them by the quiet zone", () => {
    const code: QrCode = {
      size: 3,
      modules: [
        [true, true, false],
        [false, false, false],
        [true, false, true],
      ],
    };
    expect(qrPath(code)).toBe("M4 4h2v1h-2zM4 6h1v1h-1zM6 6h1v1h-1z");
    expect(qrPath(code, 0).match(/M/g)?.length).toBe(3);
    expect(qrPath(code, 1)).toBe("M1 1h2v1h-2zM1 3h1v1h-1zM3 3h1v1h-1z");
  });

  test("an empty matrix produces an empty path", () => {
    expect(qrPath({ size: 1, modules: [[false]] })).toBe("");
  });
});
