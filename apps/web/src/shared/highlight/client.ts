import type { HighlightReply, HighlightRequest, Packed } from "./engine";
import { languageOf } from "./languages";

export type { Packed } from "./engine";

export interface HighlightPort {
  readonly post: (request: HighlightRequest) => void;
  readonly close: () => void;
}

export type Connect = (
  deliver: (reply: HighlightReply) => void,
  failed: () => void,
) => HighlightPort;

const keepLines = 40_000;

export class CodeSession {
  readonly #host: Highlighter;
  readonly #id: number;
  readonly #lang: string;
  readonly #listeners = new Set<() => void>();
  #run = 0;
  #sent = 0;
  #code = "";
  #head: string | null = null;
  #rows: (Packed | undefined)[] = [];
  #total = 0;
  #key: string | null = null;
  #version = 0;
  #open = true;

  constructor(host: Highlighter, id: number, lang: string) {
    this.#host = host;
    this.#id = id;
    this.#lang = lang;
  }

  readonly version = (): number => this.#version;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  row(index: number): Packed | undefined {
    return this.#rows[index];
  }

  update(code: string, lines: readonly string[], closed: boolean): void {
    if (!this.#open) {
      return;
    }
    const complete = closed ? lines.length : lines.length - 1;
    const head = closed ? null : (lines[complete] ?? "") || null;
    const grown = code.startsWith(this.#code);
    this.#code = code;
    this.#total = complete;
    this.#key = closed ? code : null;
    if (this.#sent === 0 && closed) {
      const kept = this.#host.kept(this.#lang, code);
      if (kept !== undefined) {
        this.#rows = [...kept];
        this.#sent = complete;
        this.#bump();
        return;
      }
    }
    if (!grown || complete < this.#sent) {
      this.#run += 1;
      this.#sent = 0;
      this.#rows = [];
      this.#bump();
    }
    if (complete === this.#sent && head === this.#head) {
      return;
    }
    this.#host.post({
      op: "lines",
      id: this.#id,
      run: this.#run,
      lang: this.#lang,
      from: this.#sent,
      lines: lines.slice(this.#sent, complete),
      head,
    });
    this.#sent = complete;
    this.#head = head;
  }

  receive(reply: HighlightReply): void {
    if (reply.run !== this.#run || !this.#open) {
      return;
    }
    if (reply.plain) {
      this.close();
      return;
    }
    reply.rows.forEach((row, index) => {
      this.#rows[reply.from + index] = row;
    });
    if (reply.head !== null && reply.head.at >= reply.from + reply.rows.length) {
      this.#rows[reply.head.at] = reply.head.row;
    }
    if (
      this.#key !== null &&
      reply.from + reply.rows.length >= this.#total &&
      this.#sent >= this.#total
    ) {
      this.#host.keep(
        this.#lang,
        this.#key,
        this.#rows.slice(0, this.#total).map((row) => row ?? []),
      );
    }
    this.#bump();
  }

  close(): void {
    if (this.#open) {
      this.#open = false;
      this.#host.drop(this.#id);
    }
  }

  #bump(): void {
    this.#version += 1;
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

export class Highlighter {
  readonly #connect: Connect | null;
  readonly #sessions = new Map<number, CodeSession>();
  readonly #kept = new Map<string, readonly Packed[]>();
  #keptLines = 0;
  #port: HighlightPort | null = null;
  #failed = false;
  #next = 1;

  constructor(connect: Connect | null) {
    this.#connect = connect;
  }

  open(lang: string): CodeSession | null {
    if (this.#connect === null || this.#failed || languageOf(lang) === null) {
      return null;
    }
    const id = this.#next;
    this.#next += 1;
    const session = new CodeSession(this, id, lang);
    this.#sessions.set(id, session);
    return session;
  }

  post(request: HighlightRequest): void {
    if (this.#connect === null || this.#failed) {
      return;
    }
    this.#port ??= this.#connect(
      (reply) => {
        this.#sessions.get(reply.id)?.receive(reply);
      },
      () => {
        this.#fail();
      },
    );
    this.#port.post(request);
  }

  drop(id: number): void {
    if (this.#sessions.delete(id)) {
      this.#port?.post({ op: "drop", id });
    }
  }

  kept(lang: string, code: string): readonly Packed[] | undefined {
    const key = `${lang}\n${code}`;
    const rows = this.#kept.get(key);
    if (rows !== undefined) {
      this.#kept.delete(key);
      this.#kept.set(key, rows);
    }
    return rows;
  }

  keep(lang: string, code: string, rows: readonly Packed[]): void {
    const key = `${lang}\n${code}`;
    if (this.#kept.has(key)) {
      return;
    }
    this.#kept.set(key, rows);
    this.#keptLines += rows.length;
    for (const [oldest, held] of this.#kept) {
      if (this.#keptLines <= keepLines || this.#kept.size <= 1) {
        break;
      }
      this.#kept.delete(oldest);
      this.#keptLines -= held.length;
    }
  }

  #fail(): void {
    this.#failed = true;
    this.#port?.close();
    this.#port = null;
    this.#sessions.clear();
  }
}
