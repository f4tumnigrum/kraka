import type { ContextUse } from "../timeline/thread";

export const contextShownAt = 0.7;

export const contextCautionAt = 0.9;

export interface ContextGauge {
  readonly percent: number;
  readonly tone: "plain" | "caution";
  readonly estimated: boolean;
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly autoCompactAt: number | null;
}

export function contextGauge(context: ContextUse | null): ContextGauge | null {
  if (context === null || context.usedTokens === null || context.windowTokens === null) {
    return null;
  }
  if (context.windowTokens <= 0) {
    return null;
  }
  const share = context.usedTokens / context.windowTokens;
  if (share < contextShownAt) {
    return null;
  }
  return {
    percent: Math.min(100, Math.floor(share * 100)),
    tone: share >= contextCautionAt ? "caution" : "plain",
    estimated: context.estimated,
    usedTokens: context.usedTokens,
    windowTokens: context.windowTokens,
    autoCompactAt: context.autoCompactAt,
  };
}
