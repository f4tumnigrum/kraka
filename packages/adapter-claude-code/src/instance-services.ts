import { spawn } from "node:child_process";
import {
  query,
  type AccountInfo,
  type ModelInfo,
  type Query,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { AdapterCallResult, AuthenticationResult, ModelCatalog } from "@kraka/environment";
import type { QuotaWindow } from "@kraka/protocol";
import { ok, rejected } from "./approvals";

const deadline = 10000;
export function claudeAccountKey(account: AccountInfo) {
  const identity = [account.email, account.organization, account.apiProvider].filter(Boolean);
  if (!identity.length) {
    const source = [account.tokenSource, account.apiKeySource].find((s) => s && s !== "none");
    if (!source) return null;
    identity.push(source);
  }
  return new Bun.CryptoHasher("sha256").update(identity.join("\n")).digest("hex");
}
type Offered = Record<string, { kind: "enum"; values: string[] }>;
export function claudeModelRows(
  models: Awaited<ReturnType<Query["supportedModels"]>>,
  selected: string | null,
) {
  return models.map((m) => {
    const options: Offered =
      m.supportsEffort && m.supportedEffortLevels?.length
        ? { effort: { kind: "enum", values: [...m.supportedEffortLevels] } }
        : {};
    return {
      id: m.value,
      slug: m.resolvedModel ?? m.value,
      displayName: m.displayName,
      isDefault: m.value === selected,
      options,
    };
  });
}
async function ask<T>(
  site: { executable: string; cwd: string; environment: Readonly<Record<string, string>> },
  use: (connection: Query) => Promise<T>,
): Promise<T | null> {
  const end = Promise.withResolvers<void>(),
    exited: Promise<void>[] = [];
  const idle: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({
      async next() {
        await end.promise;
        return { done: true, value: undefined };
      },
    }),
  };
  const connection = query({
    prompt: idle,
    options: {
      cwd: site.cwd,
      env: { ...site.environment },
      pathToClaudeCodeExecutable: site.executable,
      settingSources: [],
      spawnClaudeCodeProcess: (options) => {
        const child = spawn(options.command, options.args, {
          cwd: options.cwd,
          env: options.env,
          stdio: "pipe",
          windowsHide: true,
        });
        child.stderr.resume();
        exited.push(
          new Promise<void>((resolve) => {
            child.once("close", () => resolve());
          }),
        );
        const stop = setTimeout(() => child.kill("SIGKILL"), deadline + 4000);
        child.once("close", () => clearTimeout(stop));
        return child;
      },
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      use(connection),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), deadline);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    end.resolve();
    connection.close();
    await Promise.all(exited);
  }
}
type Site = Parameters<typeof ask>[0];
export function claudeSignIn(account: AccountInfo): "yes" | "no" | "unknown" {
  if (
    account.email ||
    (account.tokenSource && account.tokenSource !== "none") ||
    (account.apiKeySource && account.apiKeySource !== "none")
  )
    return "yes";
  return account.apiProvider && account.apiProvider !== "firstParty" ? "unknown" : "no";
}
const signedIn = (account: AccountInfo) => claudeSignIn(account) === "yes";
const efforts = ["low", "medium", "high", "xhigh", "max"] as const;
export function claudeEffort(value: unknown): { effort?: (typeof efforts)[number] } {
  const effort = efforts.find((level) => level === value);
  return effort ? { effort } : {};
}
export function claudeOptionsOffered(
  chosen: Readonly<Record<string, unknown>>,
  offered: Readonly<Record<string, { kind: string; values?: readonly string[] }>>,
) {
  return Object.entries(chosen).every(([name, value]) => {
    const option = offered[name];
    return (
      name === "effort" &&
      option?.kind === "enum" &&
      typeof value === "string" &&
      option.values?.includes(value) === true
    );
  });
}
export function claudeModelMatches(
  reported: string,
  requested: string,
  offered: readonly Pick<ModelInfo, "value" | "resolvedModel">[],
) {
  if (reported === requested) return true;
  const resolved = offered.find((m) => m.value === requested)?.resolvedModel;
  return resolved !== undefined && resolved === reported;
}

export async function claudeAuthentication(
  site: Site,
  authorize?: () => boolean,
): Promise<AdapterCallResult<{ kind: "service"; result: AuthenticationResult }>> {
  const account = await ask(site, (q) => q.accountInfo());
  if (authorize && !authorize()) return rejected("invalidState");
  const status = !account
    ? ({ state: "unknown", verifiedAt: null } as const)
    : { state: claudeSignIn(account), verifiedAt: Date.now() };
  return ok({
    kind: "service",
    result: { status, account: account && signedIn(account) ? claudeAccountKey(account) : null },
  });
}
export async function claudeModels(
  site: Site,
  selected: string | null,
  expectedAccount?: { expectedAccount: string; authorize: () => boolean },
): Promise<AdapterCallResult<{ kind: "service"; result: ModelCatalog }>> {
  const read = await ask(site, async (q) => ({
    account: await q.accountInfo(),
    models: await q.supportedModels(),
  }));
  if (!read) return rejected("operationRejected", "Claude did not list its models");
  if (expectedAccount) {
    if (!expectedAccount.authorize()) return rejected("invalidState");
    if (claudeAccountKey(read.account) !== expectedAccount.expectedAccount)
      return rejected("notAuthenticated", "Another account is signed in");
  }
  return ok({
    kind: "service",
    result: { checkedAt: Date.now(), models: claudeModelRows(read.models, selected) },
  });
}
const windows = [
  ["five_hour", 300, null],
  ["seven_day", 10080, null],
  ["seven_day_opus", 10080, "Opus"],
  ["seven_day_sonnet", 10080, "Sonnet"],
  ["seven_day_oauth_apps", 10080, "OAuth apps"],
] as const;
const required = ["five_hour", "seven_day"] as const;
type Meter = { utilization: number | null; resets_at?: string | null };
function meter(row: Meter) {
  const reset = row.resets_at == null ? Number.NaN : Date.parse(row.resets_at);
  const used = row.utilization === null ? null : Math.min(100, Math.max(0, row.utilization));
  return {
    unit: "percent" as const,
    used,
    remaining: used === null ? null : 100 - used,
    resetAt: Number.isSafeInteger(reset) ? reset : null,
  };
}
const amount = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
export async function claudeQuota(site: Site): Promise<
  AdapterCallResult<{
    kind: "service";
    result: {
      account: string;
      mode: "full" | "partial";
      windows: QuotaWindow[];
      planType: string | null;
    };
  }>
> {
  const read = await ask(site, async (q) => ({
    account: await q.accountInfo(),
    usage: await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
      skipBehaviors: true,
    }),
  }));
  if (!read) return rejected("operationRejected", "Claude did not report its usage");
  const account = claudeAccountKey(read.account);
  if (!account) return rejected("notAuthenticated");
  if (!read.usage.rate_limits_available)
    return rejected("unsupported", "This account reports no subscription usage window");
  const limits = read.usage.rate_limits;
  const rows: QuotaWindow[] = [];
  for (const [id, durationMinutes, label] of windows) {
    const row = limits?.[id];
    if (row) rows.push({ id, kind: id, durationMinutes, ...meter(row), ...(label && { label }) });
  }
  for (const row of limits?.model_scoped ?? [])
    if (row.display_name)
      rows.push({
        id: JSON.stringify(["model_scoped", row.display_name]),
        kind: "seven_day_model",
        durationMinutes: 10080,
        ...meter(row),
        label: row.display_name,
      });
  const extra = limits?.extra_usage;
  if (extra?.is_enabled) {
    const usedAmount = amount(extra.used_credits),
      limitAmount = amount(extra.monthly_limit);
    rows.push({
      id: "extra_usage",
      kind: "extra_usage",
      durationMinutes: null,
      ...meter(extra),
      ...(usedAmount === undefined ? {} : { usedAmount }),
      ...(limitAmount === undefined ? {} : { limitAmount }),
    });
  }
  const subscription = read.usage.subscription_type;
  return ok({
    kind: "service",
    result: {
      account,
      mode: required.every((id) => rows.some((row) => row.id === id)) ? "full" : "partial",
      windows: rows,
      planType: typeof subscription === "string" && subscription ? subscription : null,
    },
  });
}
