import type { WarmHint } from "../../../platform/contract";

export interface WarmClock {
  readonly now: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
}

export interface DraftState {
  readonly focused: boolean;
  readonly text: string;
}

export const warmTyping = 300;
export const warmRepeat = 60_000;

export function warmKey(hint: WarmHint): string {
  const model = hint.executor.model;
  return JSON.stringify([
    hint.projectId,
    hint.executor.instanceId,
    model === null
      ? null
      : [model.id, Object.entries(model.options).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))],
    hint.mode,
  ]);
}

export const browserClock: WarmClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => {
      clearTimeout(timer);
    };
  },
};

export class WarmTrigger {
  private hint: WarmHint | null = null;
  private key: string | null = null;
  private focused = false;
  private text = "";
  private typing: (() => void) | null = null;
  private readonly sent = new Map<string, number>();

  constructor(
    private readonly send: (hint: WarmHint) => void,
    private readonly clock: WarmClock = browserClock,
  ) {}

  offer(hint: WarmHint | null): void {
    const key = hint === null ? null : warmKey(hint);
    this.hint = hint;
    if (key === this.key) return;
    this.key = key;
    if (this.focused || this.text !== "") this.fire();
  }

  readonly draft = (state: DraftState): void => {
    const gained = state.focused && !this.focused;
    const typed = state.text !== this.text;
    this.focused = state.focused;
    this.text = state.text;
    if (gained) this.fire();
    else if (typed) this.wait();
  };

  close(): void {
    this.typing?.();
    this.typing = null;
  }

  private wait(): void {
    this.typing?.();
    this.typing = this.clock.after(warmTyping, () => {
      this.typing = null;
      this.fire();
    });
  }

  private fire(): void {
    const { hint, key } = this;
    if (hint === null || key === null) return;
    const now = this.clock.now();
    const last = this.sent.get(key);
    if (last !== undefined && now - last < warmRepeat) return;
    this.sent.set(key, now);
    this.send(hint);
  }
}
