import type { ExecutorChoice } from "./composer";
import type { Assurance } from "./environment";

export type HandoffTier = "small" | "medium" | "large";

export interface HandoffChoice {
  readonly tier?: HandoffTier;
  readonly user_notes?: string;
  readonly dispositions?: readonly { readonly type: string; readonly action: string }[];
}

export interface HandoffPreview {
  readonly to: ExecutorChoice;
  readonly tier: HandoffTier;
  readonly mode: "full" | "delta";
  readonly digest: string;
  readonly package: { readonly text: string };
  readonly est_tokens: { readonly low: number; readonly high: number };
  readonly losses: readonly {
    readonly type: string;
    readonly level: "info" | "notice" | "warning" | "blocker";
    readonly count: number;
    readonly detail?: string;
  }[];
  readonly blockers: readonly { readonly type: string; readonly actions: readonly string[] }[];
  readonly assurance?: Assurance;
  readonly committable: boolean;
  readonly blocked_by: readonly string[];
}
