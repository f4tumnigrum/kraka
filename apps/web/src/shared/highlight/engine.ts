import { createHighlighterCoreSync, type GrammarState, type HighlighterCore } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import { grammars } from "./grammars";
import { languageOf } from "./languages";
import { codeTheme, kindOfColor, themeName } from "./highlight-theme";

export type Packed = readonly number[];

export type HighlightRequest =
  | {
      readonly op: "lines";
      readonly id: number;
      readonly run: number;
      readonly lang: string;
      readonly from: number;
      readonly lines: readonly string[];
      readonly head: string | null;
    }
  | { readonly op: "drop"; readonly id: number };

export type HighlightReply =
  | { readonly id: number; readonly run: number; readonly plain: true }
  | {
      readonly id: number;
      readonly run: number;
      readonly plain: false;
      readonly from: number;
      readonly rows: readonly Packed[];
      readonly head: { readonly at: number; readonly row: Packed } | null;
    };

interface Work {
  readonly id: number;
  readonly run: number;
  readonly name: string;
  lang: string | null | undefined;
  count: number;
  queue: string[];
  state: GrammarState | undefined;
  head: string | null;
  headDone: boolean;
}

const perCall = 24;
const longestLine = 4000;

export class HighlightEngine {
  readonly #emit: (reply: HighlightReply) => void;
  readonly #budget: number;
  readonly #works = new Map<number, Work>();
  readonly #loading = new Map<string, Promise<string | null>>();
  #core: HighlighterCore | null = null;
  #running: Promise<void> | null = null;
  readonly counters = { lines: 0, heads: 0, turns: 0 };

  constructor(emit: (reply: HighlightReply) => void, budget: number) {
    this.#emit = emit;
    this.#budget = budget;
  }

  accept(request: HighlightRequest): void {
    if (request.op === "drop") {
      this.#works.delete(request.id);
      return;
    }
    let work = this.#works.get(request.id);
    if (work === undefined || work.run !== request.run) {
      work = {
        id: request.id,
        run: request.run,
        name: request.lang,
        lang: undefined,
        count: 0,
        queue: [],
        state: undefined,
        head: null,
        headDone: true,
      };
      this.#works.set(request.id, work);
    }
    if (request.from !== work.count + work.queue.length) {
      return;
    }
    work.queue.push(...request.lines);
    if (request.lines.length > 0 || request.head !== work.head) {
      work.head = request.head;
      work.headDone = request.head === null;
    }
    this.#running ??= this.#run().finally(() => {
      this.#running = null;
    });
  }

  idle(): Promise<void> {
    return this.#running ?? Promise.resolve();
  }

  #pending(): Work | null {
    for (const work of this.#works.values()) {
      if (work.lang !== null && (work.queue.length > 0 || !work.headDone)) {
        this.#works.delete(work.id);
        this.#works.set(work.id, work);
        return work;
      }
    }
    return null;
  }

  async #run(): Promise<void> {
    for (let work = this.#pending(); work !== null; work = this.#pending()) {
      if (work.lang === undefined) {
        const lang = await this.#language(work.name);
        work.lang = lang;
        if (this.#works.get(work.id) !== work) {
          continue;
        }
        if (lang === null) {
          work.queue = [];
          this.#emit({ id: work.id, run: work.run, plain: true });
          continue;
        }
      }
      this.#turn(work, work.lang ?? "");
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }

  #turn(work: Work, lang: string): void {
    const started = performance.now();
    const from = work.count;
    const rows: Packed[] = [];
    this.counters.turns += 1;
    while (work.queue.length > 0 && performance.now() - started < this.#budget) {
      const lines = work.queue.splice(0, perCall);
      const { packed, state } = this.#tokenize(lang, lines, work.state);
      work.state = state;
      work.count += lines.length;
      this.counters.lines += lines.length;
      rows.push(...packed);
    }
    let head: { readonly at: number; readonly row: Packed } | null = null;
    if (work.queue.length === 0 && !work.headDone && work.head !== null) {
      head = { at: work.count, row: this.#tokenize(lang, [work.head], work.state).packed[0] ?? [] };
      work.headDone = true;
      this.counters.heads += 1;
    }
    this.#emit({ id: work.id, run: work.run, plain: false, from, rows, head });
  }

  #tokenize(
    lang: string,
    lines: readonly string[],
    state: GrammarState | undefined,
  ): { readonly packed: Packed[]; readonly state: GrammarState | undefined } {
    const core = this.#core;
    if (core === null) {
      return { packed: lines.map(() => []), state };
    }
    const tokens = core.codeToTokensBase(lines.join("\n"), {
      lang,
      theme: themeName,
      tokenizeMaxLineLength: longestLine,
      ...(state === undefined ? {} : { grammarState: state }),
    });
    const packed = lines.map((_line, index) => {
      const row: number[] = [];
      for (const token of tokens[index] ?? []) {
        const kind = kindOfColor(token.color);
        if (row.length > 0 && row[row.length - 1] === kind) {
          row[row.length - 2] = (row[row.length - 2] ?? 0) + token.content.length;
        } else {
          row.push(token.content.length, kind);
        }
      }
      return row;
    });
    return { packed, state: core.getLastGrammarState(tokens) ?? state };
  }

  #language(written: string): Promise<string | null> {
    const name = languageOf(written);
    if (name === null) {
      return Promise.resolve(null);
    }
    const known = this.#loading.get(name);
    if (known !== undefined) {
      return known;
    }
    const loading = grammars[name]().then(
      (module) => {
        this.#core ??= createHighlighterCoreSync({
          themes: [codeTheme],
          langs: [],
          engine: createJavaScriptRegexEngine(),
        });
        this.#core.loadLanguageSync(module.default);
        const lang = module.default.at(-1)?.name ?? null;
        if (lang !== null) {
          this.#core.codeToTokensBase(" ", { lang, theme: themeName });
        }
        return lang;
      },
      () => null,
    );
    this.#loading.set(name, loading);
    return loading;
  }
}
