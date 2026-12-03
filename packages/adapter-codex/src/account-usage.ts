import * as v from "valibot";
import {
  canonicalJson,
  type NativeSessionId,
  type QuotaCredits,
  type QuotaWindow,
} from "@kraka/protocol";
import { nonnegative, optionalField, unixSeconds } from "./native-numbers";
import { CodexConnection, type Launch } from "./stdio";

const windowSchema = v.object({
  usedPercent: optionalField,
  windowDurationMins: optionalField,
  resetsAt: optionalField,
});
const groupSchema = v.object({
  limitId: v.optional(v.nullable(v.string())),
  limitName: v.optional(v.nullable(v.string())),
  primary: v.nullish(windowSchema),
  secondary: v.nullish(windowSchema),
  planType: optionalField,
  credits: optionalField,
});
const creditsSchema = v.object({
  hasCredits: v.boolean(),
  unlimited: v.boolean(),
  balance: v.nullish(v.string()),
});
export function quotaDetails(
  raw: unknown,
  sparse = false,
): {
  planType?: string | null;
  credits?: QuotaCredits | null;
} {
  const { rateLimits } = v.parse(limitsSchema, raw);
  const credits = v.safeParse(creditsSchema, rateLimits.credits);
  return {
    ...(typeof rateLimits.planType === "string" && rateLimits.planType
      ? { planType: rateLimits.planType }
      : rateLimits.planType === null && !sparse
        ? { planType: null }
        : {}),
    ...(credits.success
      ? { credits: { ...credits.output, balance: credits.output.balance ?? null } }
      : rateLimits.credits === null && !sparse
        ? { credits: null }
        : {}),
  };
}
const limitsSchema = v.object({
  rateLimits: groupSchema,
  rateLimitsByLimitId: v.nullish(v.record(v.string(), groupSchema)),
});
export function quotaWindows(raw: unknown): QuotaWindow[] {
  const { rateLimits, rateLimitsByLimitId } = v.parse(limitsSchema, raw);
  const groups = rateLimitsByLimitId ?? { [rateLimits.limitId ?? "codex"]: rateLimits };
  const names = Object.keys(groups);
  const account =
    [rateLimits.limitId, "codex"].find((id) => id != null && names.includes(id)) ?? names[0];
  return Object.entries(groups).flatMap(([group, limits]) =>
    (["primary", "secondary"] as const).flatMap((slot) => {
      const w = limits[slot];
      if (!w) return [];
      const durationMinutes = nonnegative(w.windowDurationMins),
        percent = nonnegative(w.usedPercent);
      const used = percent !== null && percent <= 100 ? percent : null;
      return [
        {
          id: JSON.stringify([group, slot]),
          kind: durationMinutes === 10080 ? "weekly" : durationMinutes === 300 ? "fiveHour" : slot,
          unit: "percent" as const,
          durationMinutes,
          used,
          remaining: used === null ? null : 100 - used,
          resetAt: unixSeconds(w.resetsAt),
          ...(group === account ? {} : { label: limits.limitName || group }),
        },
      ];
    }),
  );
}
export function verifiedQuotaAccount(raw: unknown) {
  const r = v.safeParse(
    v.object({
      userId: v.pipe(v.string(), v.minLength(1)),
      account: v.object({ type: v.literal("chatgpt"), workspaceName: v.nullish(v.string()) }),
    }),
    raw,
  );
  if (!r.success) return null;
  return new Bun.CryptoHasher("sha256")
    .update(canonicalJson([r.output.userId, r.output.account.workspaceName ?? null]))
    .digest("hex");
}
export class QuotaAccountChanged extends Error {}
export async function readCodexQuota(launch: Launch, expected: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const rpc = new CodexConnection(launch);
  const deadline = performance.now() + 10000;
  const stop = () => {
    if (rpc.child.exitCode === null) rpc.child.kill("SIGKILL");
  };
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 10000);
  const request = (method: string, params: object) =>
    rpc.request(method, params, Math.max(1, deadline - performance.now()));
  const account = async () =>
    verifiedQuotaAccount(await request("account/read", { refreshToken: false }));
  try {
    await rpc.initialize();
    if ((await account()) !== expected) throw new QuotaAccountChanged();
    const limits = await request("account/rateLimits/read", {});
    const windows = quotaWindows(limits);
    if ((await account()) !== expected) throw new QuotaAccountChanged();
    return { account: expected, mode: "full" as const, windows, ...quotaDetails(limits) };
  } finally {
    signal?.removeEventListener("abort", stop);
    clearTimeout(timer);
    await rpc.close();
  }
}
export async function readSessionFee(rpc: CodexConnection, id: NativeSessionId, timeout = 10000) {
  const { threadUsage } = v.parse(
    v.object({
      threadUsage: v.nullish(
        v.object({
          nativeUsageUsdMicros: optionalField,
          estimatedUsageUsdMicros: optionalField,
          estimatedUsageCreditsMicros: optionalField,
        }),
      ),
    }),
    await rpc.request("account/usage/read", { threadId: id }, timeout),
  );
  const amounts = [];
  for (const [key, currency, priceSource] of [
    ["nativeUsageUsdMicros", "USD", "reported"],
    ["estimatedUsageUsdMicros", "USD", "providerEstimated"],
    ["estimatedUsageCreditsMicros", "credits", "providerEstimated"],
  ] as const) {
    const micros = nonnegative(threadUsage?.[key]);
    if (micros !== null) amounts.push({ amount: micros / 1000000, currency, priceSource });
  }
  return { scope: "session" as const, nativeSessionId: id, amounts };
}
