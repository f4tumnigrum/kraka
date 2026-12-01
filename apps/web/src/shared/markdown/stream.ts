import type { MdBlock } from "./nodes";
import { parseBlocks } from "./parse";
import { repair } from "./repair";

const lineBreak = /\r\n?|\n/g;
const none: readonly MdBlock[] = [];

function lineOffset(source: string, line: number): number {
  if (line <= 0) {
    return 0;
  }
  lineBreak.lastIndex = 0;
  let seen = 0;
  for (let match = lineBreak.exec(source); match !== null; match = lineBreak.exec(source)) {
    seen += 1;
    if (seen === line) {
      return match.index + match[0].length;
    }
  }
  return source.length;
}

export class MarkdownStream {
  #text = "";
  #live = false;
  #settled = 0;
  #done: MdBlock[] = [];
  #blocks: readonly MdBlock[] = none;
  #whole = false;
  #fresh = true;
  readonly counters = { parsed: 0, settled: 0, resets: 0 };

  update(text: string, live: boolean): readonly MdBlock[] {
    if (!this.#fresh && text === this.#text && live === this.#live) {
      return this.#blocks;
    }
    if (!this.#fresh && !text.startsWith(this.#text)) {
      this.#settled = 0;
      this.#done = [];
      this.#whole = false;
      this.counters.resets += 1;
    }
    this.#fresh = false;
    this.#text = text;
    this.#live = live;
    if (!this.#whole) {
      const tail = text.slice(this.#settled);
      const shown = live ? repair(tail) : tail;
      const parsed = parseBlocks(shown);
      this.counters.parsed += shown.length;
      if (!parsed.references) {
        const last = parsed.nodes.length - 1;
        const keep =
          parsed.nodes[last]?.type === "paragraph" && parsed.nodes[last - 1]?.type === "terms"
            ? last - 1
            : last;
        if (keep > 0) {
          this.#done.push(...parsed.nodes.slice(0, keep));
          this.#settled += lineOffset(shown, parsed.starts[keep] ?? 0);
          this.counters.settled += keep;
        }
        this.#blocks = [...this.#done, ...parsed.nodes.slice(Math.max(keep, 0))];
        return this.#blocks;
      }
      this.#whole = true;
      this.#settled = 0;
      this.#done = [];
    }
    const shown = live ? repair(text) : text;
    this.counters.parsed += shown.length;
    this.#blocks = parseBlocks(shown).nodes;
    return this.#blocks;
  }
}
