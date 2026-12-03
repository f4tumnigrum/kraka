import type { UsageBucket, UsageHistory, UsagePeriod } from "@kraka/interface-core";

const hour = 3_600_000;

interface Line {
  readonly instance: "claude" | "codex" | "opencode" | "pi";
  readonly model: string;
  readonly weight: number;
  readonly often: number;
  readonly rates: readonly [number, number, number, number] | null;
}

const lines: readonly Line[] = [
  {
    instance: "claude",
    model: "claude-opus-5-5",
    weight: 9,
    often: 0.8,
    rates: [5, 0.5, 6.25, 25],
  },
  {
    instance: "claude",
    model: "claude-sonnet-5-5",
    weight: 6,
    often: 0.7,
    rates: [3, 0.3, 3.75, 15],
  },
  { instance: "claude", model: "claude-haiku-5", weight: 2, often: 0.4, rates: [1, 0.1, 1.25, 5] },
  { instance: "codex", model: "gpt-5.5", weight: 7, often: 0.9, rates: [2.5, 0.25, 2.5, 20] },
  { instance: "codex", model: "gpt-5.5-mini", weight: 2, often: 0.3, rates: [0.4, 0.04, 0.4, 3.2] },
  {
    instance: "opencode",
    model: "anthropic/claude-sonnet-5-5",
    weight: 2,
    often: 0.35,
    rates: [3, 0.3, 3.75, 15],
  },
  { instance: "opencode", model: "local/qwen3-coder-30b", weight: 3, often: 0.3, rates: null },
  { instance: "pi", model: "claude-sonnet-5-5", weight: 1, often: 0.2, rates: [3, 0.3, 3.75, 15] },
];

function dice(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function startsOf(period: UsagePeriod, now: number): readonly number[] {
  if (period === "day") {
    const last = Math.floor(now / hour) * hour;
    return Array.from({ length: 24 }, (_, index) => last - (23 - index) * hour);
  }
  const days = period === "week" ? 7 : period === "month" ? 30 : 90;
  const today = new Date(now);
  return Array.from({ length: days }, (_, index) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - index)).getTime(),
  );
}

export function sampleUsage(
  instance: Readonly<Record<Line["instance"], string>>,
  period: UsagePeriod,
  now: number,
): UsageHistory {
  const starts = startsOf(period, now);
  const hourly = period === "day";
  const buckets: UsageBucket[] = [];
  for (const start of starts) {
    const at = new Date(start);
    const quiet = hourly
      ? at.getHours() < 8 || at.getHours() > 22
        ? 0.15
        : 1
      : at.getDay() === 0 || at.getDay() === 6
        ? 0.3
        : 1;
    lines.forEach((line, index) => {
      const roll = dice(Math.floor(start / hour) * 31 + index * 7919);
      if (roll() > line.often * (quiet < 1 ? 0.5 : 1)) {
        return;
      }
      const scale = line.weight * quiet * (0.35 + roll() * 1.3) * (hourly ? 90_000 : 1_400_000);
      const tokens = {
        input: Math.round(scale * 0.07),
        cacheRead: Math.round(scale * 0.82),
        cacheWrite: Math.round(scale * 0.08),
        output: Math.round(scale * 0.03),
      };
      const rates = line.rates;
      const costByKind =
        rates === null
          ? null
          : {
              input: (tokens.input * rates[0]) / 1e6,
              cacheRead: (tokens.cacheRead * rates[1]) / 1e6,
              cacheWrite: (tokens.cacheWrite * rates[2]) / 1e6,
              output: (tokens.output * rates[3]) / 1e6,
            };
      const used = tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output;
      buckets.push({
        start,
        instanceId: instance[line.instance],
        model: line.model,
        tokens,
        cost:
          costByKind === null
            ? null
            : costByKind.input + costByKind.cacheRead + costByKind.cacheWrite + costByKind.output,
        costByKind,
        saved: rates === null ? null : (tokens.cacheRead * (rates[0] - rates[1])) / 1e6,
        unpricedTokens: rates === null ? used : 0,
      });
    });
  }
  const reach = hourly ? 1 : starts.length / 7;
  const threads = {
    [instance.claude]: Math.round(11 * reach),
    [instance.codex]: Math.round(6 * reach),
    [instance.opencode]: Math.round(3 * reach),
    [instance.pi]: Math.round(1 * reach),
  };
  return {
    grain: hourly ? "hour" : "day",
    starts,
    buckets,
    threads,
    threadCount: Object.values(threads).reduce((sum, count) => sum + count, 0),
  };
}
