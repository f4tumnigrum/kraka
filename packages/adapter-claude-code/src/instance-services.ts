import { spawn } from "node:child_process";
import {
  query,
  type AccountInfo,
  type Query,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { AdapterCallResult, AuthenticationResult, ModelCatalog } from "@kraka/environment";
import type { QuotaWindow } from "@kraka/protocol";
import { ok, rejected } from "./approvals";

const deadline = 10000;
/** An opaque identity for the signed-in account. Null when the CLI names no account at all. */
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
    // Only an effort level the catalog lists can later be selected.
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
/** Starts the CLI for this instance with no input, asks it one thing, and waits for its exit. */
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
const signedIn = (account: AccountInfo) =>
  !!(
    account.email ||
    (account.tokenSource && account.tokenSource !== "none") ||
    (account.apiKeySource && account.apiKeySource !== "none")
  );

export async function claudeAuthentication(
  site: Site,
  authorize?: () => boolean,
): Promise<AdapterCallResult<{ kind: "service"; result: AuthenticationResult }>> {
  const account = await ask(site, (q) => q.accountInfo());
  if (authorize && !authorize()) return rejected("invalidState");
  // No answer leaves the account unknown. Only the CLI's own report says signed in or out.
  const status = !account
    ? ({ state: "unknown", verifiedAt: null } as const)
    : { state: signedIn(account) ? ("yes" as const) : ("no" as const), verifiedAt: Date.now() };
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
  ["five_hour", 300],
  ["seven_day", 10080],
] as const;
/** Subscription windows as the account reports them. An account billed by usage has none. */
export async function claudeQuota(site: Site): Promise<
  AdapterCallResult<{
    kind: "service";
    result: { account: string; mode: "full" | "partial"; windows: QuotaWindow[] };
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
  const rows: QuotaWindow[] = [];
  for (const [id, durationMinutes] of windows) {
    const row = read.usage.rate_limits?.[id];
    if (!row) continue;
    const reset = row.resets_at === null ? Number.NaN : Date.parse(row.resets_at);
    const used = row.utilization === null ? null : Math.min(100, Math.max(0, row.utilization));
    rows.push({
      id,
      kind: id,
      unit: "percent",
      durationMinutes,
      used,
      remaining: used === null ? null : 100 - used,
      resetAt: Number.isSafeInteger(reset) ? reset : null,
    });
  }
  return ok({
    kind: "service",
    result: { account, mode: rows.length === windows.length ? "full" : "partial", windows: rows },
  });
}
