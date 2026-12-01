import type { Frame } from "./rows";

function width(unit: number): number {
  if (unit < 0x80) {
    return 1;
  }
  if (unit < 0x800) {
    return 2;
  }
  return unit >= 0xd800 && unit <= 0xdbff ? 4 : 3;
}

export function utf8Length(text: string): number {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const size = width(text.charCodeAt(at));
    bytes += size;
    if (size === 4) {
      at += 1;
    }
  }
  return bytes;
}

export function utf8Index(text: string, bytes: number): number {
  let seen = 0;
  let at = 0;
  while (at < text.length && seen < bytes) {
    const size = width(text.charCodeAt(at));
    seen += size;
    at += size === 4 ? 2 : 1;
  }
  return at;
}

interface Piece {
  readonly offset: number;
  readonly end: number;
  readonly text: string;
}

interface TextBlock {
  covered: number;
  pieces: Piece[];
  tail: string | null;
  reach: number;
}

const rememberedDone = 256;

export class LiveText {
  readonly #blocks = new Map<string, TextBlock>();
  readonly #done = new Set<string>();

  has(block: string): boolean {
    return this.#blocks.has(block);
  }

  finished(block: string): boolean {
    return this.#done.has(block);
  }

  frame(frame: Frame): boolean {
    const id = frame.block_id;
    if (frame.abandon === true) {
      return this.#blocks.delete(id);
    }
    if (this.#done.has(id) || frame.data === undefined || !("text" in frame.data)) {
      return false;
    }
    const text = frame.data.text;
    if (typeof text !== "string" || frame.end <= frame.offset) {
      return false;
    }
    const block = this.#blocks.get(id) ?? { covered: 0, pieces: [], tail: "", reach: 0 };
    this.#blocks.set(id, block);
    if (frame.end <= block.covered) {
      return false;
    }
    const piece: Piece = { offset: frame.offset, end: frame.end, text };
    const last = block.pieces.at(-1);
    if (last === undefined || last.offset <= piece.offset) {
      block.pieces.push(piece);
    } else {
      const at = block.pieces.findIndex((known) => known.offset > piece.offset);
      block.pieces.splice(at, 0, piece);
      block.tail = null;
      return true;
    }
    if (block.tail !== null) {
      const from = Math.max(block.reach, block.covered);
      if (piece.offset > from) {
        return false;
      }
      if (piece.end <= from) {
        return false;
      }
      block.tail +=
        piece.offset === from
          ? piece.text
          : piece.text.slice(utf8Index(piece.text, from - piece.offset));
      block.reach = piece.end;
    }
    return true;
  }

  cover(id: string, upto: number, last: boolean): boolean {
    if (last) {
      this.#done.add(id);
      if (this.#done.size > rememberedDone) {
        for (const oldest of this.#done) {
          this.#done.delete(oldest);
          break;
        }
      }
      return this.#blocks.delete(id);
    }
    const block = this.#blocks.get(id);
    if (block === undefined) {
      this.#blocks.set(id, { covered: upto, pieces: [], tail: "", reach: upto });
      return false;
    }
    if (upto <= block.covered) {
      return false;
    }
    block.covered = upto;
    block.pieces = block.pieces.filter((piece) => piece.end > upto);
    block.tail = null;
    return true;
  }

  keep(open: readonly string[]): readonly string[] {
    const dropped: string[] = [];
    for (const id of this.#blocks.keys()) {
      if (!open.includes(id)) {
        this.#blocks.delete(id);
        dropped.push(id);
      }
    }
    return dropped;
  }

  drop(id: string): boolean {
    return this.#blocks.delete(id);
  }

  clear(): void {
    this.#blocks.clear();
    this.#done.clear();
  }

  tail(id: string): string {
    const block = this.#blocks.get(id);
    if (block === undefined) {
      return "";
    }
    if (block.tail === null) {
      let text = "";
      let at = block.covered;
      for (const piece of block.pieces) {
        if (piece.end <= at) {
          continue;
        }
        if (piece.offset > at) {
          break;
        }
        text +=
          piece.offset === at
            ? piece.text
            : piece.text.slice(utf8Index(piece.text, at - piece.offset));
        at = piece.end;
      }
      block.tail = text;
      block.reach = at;
    }
    return block.tail;
  }
}

export interface OutputTail {
  readonly lines: readonly string[];
  readonly open: string;
  readonly skipped: number;
}

export const emptyOutput: OutputTail = { lines: [], open: "", skipped: 0 };

interface OutputBlock {
  end: number;
  decoder: TextDecoder;
  carry: string;
  lines: string[];
  open: string;
  returned: boolean;
  skipped: number;
}

const ansiEscape = "\u001b";
const sequences = new RegExp(
  `${ansiEscape}\\[[0-?]*[ -/]*[@-~]|${ansiEscape}\\][^\\u0007${ansiEscape}]*(?:\\u0007|${ansiEscape}\\\\)|${ansiEscape}[@-Z\\\\-_]`,
  "g",
);
const unfinished = new RegExp(
  `${ansiEscape}(?:\\[[0-?]*[ -/]*|\\][^\\u0007${ansiEscape}]*${ansiEscape}?)?$`,
);
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function bytesOf(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) {
    bytes[at] = binary.charCodeAt(at);
  }
  return bytes;
}

export const maxOutputLines = 400;

export class LiveOutput {
  readonly #blocks = new Map<string, OutputBlock>();

  frame(frame: Frame): boolean {
    const id = frame.block_id;
    if (frame.abandon === true) {
      return this.#blocks.delete(id);
    }
    if (frame.data === undefined || !("b64" in frame.data) || typeof frame.data.b64 !== "string") {
      return false;
    }
    let bytes: Uint8Array;
    try {
      bytes = bytesOf(frame.data.b64);
    } catch {
      return false;
    }
    const block = this.#blocks.get(id) ?? {
      end: frame.offset,
      decoder: new TextDecoder("utf-8"),
      carry: "",
      lines: [],
      open: "",
      returned: false,
      skipped: frame.offset,
    };
    this.#blocks.set(id, block);
    if (frame.end <= block.end) {
      return false;
    }
    if (frame.offset > block.end) {
      block.skipped += frame.offset - block.end;
      block.decoder = new TextDecoder("utf-8");
      block.carry = "";
    } else if (frame.offset < block.end) {
      bytes = bytes.subarray(block.end - frame.offset);
    }
    block.end = frame.end;
    this.#write(block, block.carry + block.decoder.decode(bytes, { stream: true }));
    return true;
  }

  #write(block: OutputBlock, raw: string): void {
    const cut = unfinished.exec(raw);
    block.carry = cut === null ? "" : cut[0];
    const text = (cut === null ? raw : raw.slice(0, cut.index))
      .replace(sequences, "")
      .replace(controls, "");
    for (const char of text) {
      if (char === "\n") {
        block.lines.push(block.open);
        block.open = "";
        block.returned = false;
      } else if (char === "\r") {
        block.returned = true;
      } else {
        if (block.returned) {
          block.open = "";
          block.returned = false;
        }
        block.open += char;
      }
    }
    if (block.lines.length > maxOutputLines) {
      block.lines = block.lines.slice(-maxOutputLines);
    }
  }

  drop(id: string): boolean {
    return this.#blocks.delete(id);
  }

  clear(): void {
    this.#blocks.clear();
  }

  tail(id: string): OutputTail {
    const block = this.#blocks.get(id);
    return block === undefined
      ? emptyOutput
      : { lines: [...block.lines], open: block.open, skipped: block.skipped };
  }
}
