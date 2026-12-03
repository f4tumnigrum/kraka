import type { AdapterFamily, Catalog } from "./work";

export interface QuotaWindow {
  readonly id: string;
  readonly label: string | null;
  readonly minutes: number | null;
  readonly remaining: number | null;
  readonly resetAt: number | null;
  readonly stale: boolean;
}

export interface QuotaCredits {
  readonly unlimited: boolean;
  readonly balance: string | null;
}

export interface AccountQuota {
  readonly instanceId: string;
  readonly standing: "current" | "stale" | "failed" | "unread" | "unsupported";
  readonly windows: readonly QuotaWindow[];
  readonly plan: string | null;
  readonly credits: QuotaCredits | null;
  readonly observedAt: number | null;
}

export type QuotaSpan = "fiveHour" | "weekly" | "monthly" | "other";

export interface QuotaLine {
  readonly id: string;
  readonly span: QuotaSpan;
  readonly scope: string | null;
  readonly minutes: number | null;
  readonly remaining: number | null;
  readonly resetAt: number | null;
  readonly tone: "plain" | "low" | "out";
}

export interface QuotaAccount {
  readonly instanceId: string;
  readonly family: AdapterFamily;
  readonly name: string;
  readonly standing: AccountQuota["standing"];
  readonly plan: string | null;
  readonly credits: QuotaCredits | null;
  readonly observedAt: number | null;
  readonly lines: readonly QuotaLine[];
}

const day = 1440;
const order: readonly QuotaSpan[] = ["fiveHour", "weekly", "monthly", "other"];

function spanOf(minutes: number | null): QuotaSpan {
  if (minutes === 300) {
    return "fiveHour";
  }
  if (minutes === 7 * day) {
    return "weekly";
  }
  return minutes !== null && minutes >= 28 * day && minutes <= 31 * day ? "monthly" : "other";
}

function lineOf(window: QuotaWindow, now: number): QuotaLine {
  const past = window.resetAt !== null && window.resetAt <= now;
  const remaining =
    window.stale || past || window.remaining === null
      ? null
      : Math.min(100, Math.max(0, Math.round(window.remaining)));
  return {
    id: window.id,
    span: spanOf(window.minutes),
    scope: window.label,
    minutes: window.minutes,
    remaining,
    resetAt: past ? null : window.resetAt,
    tone: remaining === null || remaining > 20 ? "plain" : remaining > 10 ? "low" : "out",
  };
}

function linesOf(windows: readonly QuotaWindow[], now: number): readonly QuotaLine[] {
  const lines = windows.map((window) => lineOf(window, now));
  return order.flatMap((span) => {
    const held = lines.filter((line) => line.span === span);
    const whole = span === "other" ? [] : held.filter((line) => line.scope === null).slice(0, 1);
    return [...whole, ...held.filter((line) => span === "other" || line.scope !== null)];
  });
}

export function quotaAccounts(
  catalog: Catalog,
  quotas: readonly AccountQuota[],
  now: number,
): readonly QuotaAccount[] {
  return catalog.executors
    .filter((instance) => instance.enabled)
    .map((instance) => {
      const quota = quotas.find((known) => known.instanceId === instance.id);
      return {
        instanceId: instance.id,
        family: instance.family,
        name: instance.name,
        standing: quota?.standing ?? "unread",
        plan: quota?.plan ?? null,
        credits: quota?.credits ?? null,
        observedAt: quota?.observedAt ?? null,
        lines: quota === undefined ? [] : linesOf(quota.windows, now),
      };
    });
}

export function quotaGlance(accounts: readonly QuotaAccount[]): readonly QuotaAccount[] {
  return accounts
    .map((account) => ({
      ...account,
      lines: account.lines.filter((line) => line.span === "fiveHour" || line.span === "weekly"),
    }))
    .filter((account) => account.lines.length > 0 || account.standing === "failed");
}
