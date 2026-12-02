export interface Bulk {
  readonly chars: number;
  readonly breaks: number;
  readonly rows: number;
}

export type FollowMode = "pinned" | "free";

export interface Anchor {
  readonly key: string;
  readonly offset: number;
}

export interface Follow {
  readonly mode: FollowMode;
  readonly anchor: Anchor | null;
}

export type FollowEvent =
  | { readonly kind: "opened"; readonly restore: Anchor | null }
  | { readonly kind: "sent" }
  | { readonly kind: "latest" }
  | {
      readonly kind: "moved";
      readonly up: boolean;
      readonly gap: number;
      readonly anchor: Anchor | null;
    };

export const pinned: Follow = { mode: "pinned", anchor: null };

export const rearmGap = 24;

export function follow(state: Follow, event: FollowEvent): Follow {
  switch (event.kind) {
    case "opened":
      return event.restore === null ? pinned : { mode: "free", anchor: event.restore };
    case "sent":
    case "latest":
      return pinned;
    case "moved":
      if (event.up) {
        return event.gap <= 1 ? state : { mode: "free", anchor: event.anchor };
      }
      if (event.gap <= rearmGap) {
        return pinned;
      }
      return state.mode === "pinned" ? pinned : { mode: "free", anchor: event.anchor };
  }
}

export function spacerOf(viewport: number, below: number, inset: number): number {
  return Math.max(0, Math.ceil(viewport - below - inset));
}

export interface Measure {
  readonly width: number;
  readonly line: number;
  readonly glyph: number;
}

export const defaultMeasure: Measure = { width: 736, line: 24, glyph: 7.4 };

const wide = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u;

export function estimateHeight(
  bulk: Bulk,
  sample: string,
  measure: Measure = defaultMeasure,
): number {
  const glyph = wide.test(sample) ? measure.glyph * 1.9 : measure.glyph;
  const perLine = Math.max(12, Math.floor(measure.width / glyph));
  const lines = bulk.chars === 0 ? 0 : bulk.breaks + Math.ceil(bulk.chars / perLine);
  return Math.round(72 + lines * measure.line + bulk.rows * 30);
}

export function indexAt(count: number, topAt: (index: number) => number, position: number): number {
  let low = 0;
  let high = count - 1;
  let found = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (topAt(middle) <= position) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

export interface Span {
  readonly from: number;
  readonly to: number;
}

export function rangeAround(
  heights: readonly number[],
  index: number,
  viewport: number,
  screens: number,
): Span {
  if (heights.length === 0) {
    return { from: 0, to: -1 };
  }
  const at = Math.min(Math.max(index, 0), heights.length - 1);
  const budget = viewport * screens;
  let from = at;
  let to = at;
  let above = 0;
  let below = heights[at] ?? 0;
  while (from > 0 && above < budget) {
    from -= 1;
    above += heights[from] ?? 0;
  }
  while (to < heights.length - 1 && below < budget + viewport) {
    to += 1;
    below += heights[to] ?? 0;
  }
  return { from, to };
}

export function easeToward(current: number, target: number, elapsed: number): number {
  const distance = target - current;
  if (Math.abs(distance) <= 0.5) {
    return target;
  }
  const share = 1 - Math.exp(-Math.max(0, elapsed) / 70);
  const step = distance * share;
  return Math.abs(step) < 1 ? current + Math.sign(distance) : current + step;
}

export interface Pace {
  readonly shown: number;
  readonly rate: number;
}

export const revealLag = 150;

export function reveal(pace: Pace, available: number, elapsed: number): Pace {
  if (available <= pace.shown) {
    return { shown: available, rate: pace.rate };
  }
  const backlog = available - pace.shown;
  const wanted = (backlog / revealLag) * 1000;
  const blend = 1 - Math.exp(-Math.max(0, elapsed) / 120);
  const rate = Math.max(40, pace.rate + (wanted - pace.rate) * blend);
  const step = Math.max(1, (rate * Math.max(0, elapsed)) / 1000);
  return { shown: Math.min(available, pace.shown + step), rate };
}
