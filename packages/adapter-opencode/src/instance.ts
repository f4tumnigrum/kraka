import * as v from "valibot";
import { NativeSessionIdSchema, type QuotaWindow } from "@kraka/protocol";
import type {
  AuthenticationResult,
  FamilyProbe,
  LoginResult,
  NativeDiscoveryPage,
  NativeDiscoveryRequest,
  ServiceRequest,
} from "@kraka/environment";
import { setTimeout as delay } from "node:timers/promises";
import type { OpenCodeService } from "./service";
import { historyRow, modelList, page } from "./wire";

const text = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
async function read(service: OpenCodeService, path: string, init: RequestInit = {}) {
  const response = await service.request(path, init);
  if (response.status !== 200) throw Error("Unexpected OpenCode HTTP status " + response.status);
  return (await response.json()) as unknown;
}
const directoryQuery = (directory: string) =>
  "?location[directory]=" + encodeURIComponent(directory);

export const warmup = { attempts: 8, delayMs: 400 };
export async function listModels(
  service: OpenCodeService,
  directory: string,
  now: number,
): Promise<NonNullable<FamilyProbe["models"]>> {
  let { data } = v.parse(modelList, await read(service, "/api/model" + directoryQuery(directory)));
  for (let attempt = 0; !data.length && attempt < warmup.attempts; attempt++) {
    await delay(warmup.delayMs);
    ({ data } = v.parse(modelList, await read(service, "/api/model" + directoryQuery(directory))));
  }
  const qualified = (model: { id: string; providerID?: string | undefined }) =>
    model.providerID ? model.providerID + "/" + model.id : model.id;
  const fallback = await read(service, "/api/model/default" + directoryQuery(directory)).then(
    (raw) => {
      const parsed = v.safeParse(
        v.object({ data: v.nullable(v.object({ id: text, providerID: v.optional(text) })) }),
        raw,
      );
      return parsed.success && parsed.output.data ? qualified(parsed.output.data) : null;
    },
    () => null,
  );
  const ids = data.map(qualified);
  const preferred = fallback !== null && ids.includes(fallback) ? fallback : ids[0];
  return {
    checkedAt: now,
    models: data.map((model, index) => ({
      id: ids[index] ?? model.id,
      displayName: model.name ?? model.id,
      slug: ids[index] ?? model.id,
      isDefault: ids[index] === preferred,
      ...(!model.enabled || (model.status && model.status !== "active")
        ? { unavailableReason: model.enabled ? "Model status is " + model.status : "Disabled" }
        : {}),
      ...(model.limit?.context ? { contextWindowTokens: model.limit.context } : {}),
      options: model.variants.length
        ? { variant: { kind: "enum" as const, values: model.variants.map((x) => x.id) } }
        : ({} as Record<string, { kind: "enum"; values: string[] }>),
    })),
  };
}
const credential = v.object({
  id: text,
  integrationID: v.optional(text),
  label: v.optional(text),
  active: v.optional(v.boolean()),
});
const formField = v.looseObject({
  key: text,
  hidden: v.optional(v.boolean()),
  required: v.optional(v.boolean()),
  default: v.optional(v.unknown()),
});
const method = v.looseObject({
  type: v.string(),
  id: v.optional(text),
  form: v.optional(v.array(formField)),
});
const integration = v.looseObject({
  id: text,
  oauth: v.optional(v.boolean()),
  methods: v.optional(v.array(method)),
  connections: v.optional(
    v.array(
      v.looseObject({
        type: v.string(),
        id: v.optional(text),
        name: v.optional(text),
        label: v.optional(v.string()),
      }),
    ),
  ),
});
async function integrations(service: OpenCodeService) {
  const { data } = v.parse(
    v.object({ data: v.array(v.unknown()) }),
    await read(service, "/api/integration"),
  );
  return data.flatMap((raw) => {
    const parsed = v.safeParse(integration, raw);
    return parsed.success ? [parsed.output] : [];
  });
}
export async function checkAuthentication(
  service: OpenCodeService,
  now: number,
): Promise<AuthenticationResult> {
  try {
    const { data } = v.parse(
      v.object({ data: v.array(v.unknown()) }),
      await read(service, "/api/credential"),
    );
    const active = data.flatMap((raw) => {
      const parsed = v.safeParse(credential, raw);
      return parsed.success && parsed.output.active
        ? [
            (parsed.output.integrationID ?? "opencode") +
              ":" +
              (parsed.output.label ?? parsed.output.id),
          ]
        : [];
    });
    const environment = await integrations(service).then(
      (list) =>
        list.flatMap((entry) =>
          (entry.connections ?? []).flatMap((c) =>
            c.type === "env" && c.name ? [entry.id + ":env:" + c.name] : [],
          ),
        ),
      () => [],
    );
    const accounts = [...active, ...environment];
    const [only, ...others] = accounts;
    if (!only) return { status: { state: "no", verifiedAt: now }, account: null };
    return { status: { state: "yes", verifiedAt: now }, account: others.length ? null : only };
  } catch {
    return { status: { state: "unknown", verifiedAt: now }, account: null };
  }
}
export type OAuthTarget = {
  integration: string;
  method: string | null;
  answer: Record<string, unknown>;
};
export async function oauthIntegration(service: OpenCodeService): Promise<OAuthTarget | null> {
  const list = await integrations(service);
  const ordered = [...list.filter((entry) => entry.id === "opencode"), ...list];
  for (const entry of ordered) {
    if (entry.oauth) return { integration: entry.id, method: null, answer: {} };
    for (const m of entry.methods ?? []) {
      if (m.type !== "oauth" || !m.id) continue;
      const fields = m.form ?? [];
      if (fields.some((f) => f.default === undefined && (f.required || !f.hidden))) continue;
      const answer = Object.fromEntries(fields.map((f) => [f.key, f.default]));
      return { integration: entry.id, method: m.id, answer };
    }
  }
  return null;
}
const meter = v.object({
  kind: text,
  durationMs: v.optional(count),
  used: v.pipe(v.number(), v.minValue(0)),
  limit: v.pipe(v.number(), v.minValue(0)),
  resetsInMs: v.optional(count),
});
const goMeter = v.object({
  percent: v.pipe(v.number(), v.minValue(0), v.maxValue(100)),
  limited: v.boolean(),
  resetsAt: v.number(),
});
const budget = v.looseObject({
  id: text,
  limit: v.number(),
  spent: v.number(),
  coverage: v.optional(v.string()),
  models: v.optional(v.array(v.looseObject({ name: v.optional(v.string()) }))),
  resetsAt: v.number(),
});
const limits = v.object({
  data: v.nullable(
    v.looseObject({
      workspace: v.object({ id: text }),
      windows: v.optional(v.array(v.unknown())),
      go: v.optional(v.record(v.string(), v.unknown())),
      budgets: v.optional(v.array(v.unknown())),
    }),
  ),
});
const goWindows: Readonly<Record<string, { minutes: number | null; label: string }>> = {
  rolling: { minutes: 300, label: "OpenCode Go 5-hour" },
  weekly: { minutes: 10080, label: "OpenCode Go weekly" },
  monthly: { minutes: null, label: "OpenCode Go monthly" },
};
const percentUsed = (value: number) => Math.min(100, Math.max(0, Math.round(value)));
export const quotaAccount = (workspace: string) =>
  "workspace:" + new Bun.CryptoHasher("sha256").update(workspace).digest("hex").slice(0, 16);
export async function readLimits(service: OpenCodeService, now: number, signal?: AbortSignal) {
  const response = await service.request(
    "/api/experimental/usage/limits",
    {},
    signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : undefined,
  );
  if (response.status !== 200) throw Error("Unexpected OpenCode HTTP status " + response.status);
  const { data } = v.parse(limits, await response.json());
  if (!data) return null;
  const windows: QuotaWindow[] = [];
  let skipped = 0;
  for (const [name, raw] of Object.entries(data.go ?? {})) {
    const parsed = v.safeParse(goMeter, raw);
    const known = goWindows[name];
    if (!parsed.success || !known) {
      skipped++;
      continue;
    }
    const used = percentUsed(parsed.output.percent);
    windows.push({
      id: "go-" + name,
      kind: "go-" + name,
      unit: "percent",
      durationMinutes: known.minutes,
      used,
      remaining: 100 - used,
      resetAt: Math.round(parsed.output.resetsAt),
      label: known.label,
    });
  }
  for (const raw of data.budgets ?? []) {
    const parsed = v.safeParse(budget, raw);
    if (!parsed.success || parsed.output.limit <= 0) {
      skipped++;
      continue;
    }
    const b = parsed.output,
      used = percentUsed((b.spent / b.limit) * 100);
    const names = (b.models ?? []).flatMap((m) => (m.name ? [m.name] : []));
    windows.push({
      id: "budget-" + b.id,
      kind: "budget",
      unit: "percent",
      durationMinutes: null,
      used,
      remaining: 100 - used,
      resetAt: Math.round(b.resetsAt),
      label: b.coverage === "models" && names.length ? names.join(", ") : "Workspace budget",
      usedAmount: b.spent,
      limitAmount: b.limit,
    });
  }
  for (const raw of data.windows ?? []) {
    const parsed = v.safeParse(meter, raw);
    if (!parsed.success || parsed.output.limit === 0) {
      skipped++;
      continue;
    }
    const m = parsed.output,
      used = Math.min(100, Math.round((m.used / m.limit) * 100));
    windows.push({
      id: m.kind,
      kind: m.kind,
      unit: "percent",
      durationMinutes: m.durationMs === undefined ? null : Math.round(m.durationMs / 60000),
      used,
      remaining: 100 - used,
      resetAt: m.resetsInMs === undefined ? null : now + m.resetsInMs,
      usedAmount: m.used,
      limitAmount: m.limit,
    });
  }
  return {
    account: quotaAccount(data.workspace.id),
    mode: skipped ? ("partial" as const) : ("full" as const),
    windows,
  };
}
const attemptStatus = v.object({
  data: v.object({
    status: v.picklist(["pending", "complete", "failed", "expired"]),
    time: v.optional(v.object({ expires: v.optional(v.number()) })),
  }),
});
const connected = v.object({
  data: v.object({
    attemptID: text,
    url: v.pipe(text, v.url()),
    mode: v.optional(v.string()),
    time: v.optional(v.object({ expires: v.optional(v.number()) })),
  }),
});
export class OpenCodeLogins {
  private readonly running = new Map<
    string,
    { result: LoginResult; integration: OAuthTarget; stop: () => void }
  >();
  constructor(private readonly pollMs = 1000) {}
  async invoke(
    service: OpenCodeService,
    req: Extract<ServiceRequest, { kind: "login" | "cancelLogin" }>,
  ): Promise<LoginResult> {
    const flow = req.flow;
    if (req.kind === "cancelLogin") {
      const active = this.running.get(flow.flowId);
      if (
        !active ||
        active.result.nativeLoginId !== req.nativeLoginId ||
        active.result.instanceId !== flow.instanceId ||
        active.result.ownerSessionId !== flow.ownerSessionId ||
        active.result.configVersion !== flow.configVersion ||
        !Bun.deepEquals(active.result.credential, flow.credential)
      )
        throw Error("Unknown login");
      active.stop();
      const base = `/api/integration/${encodeURIComponent(active.integration.integration)}`;
      if (active.integration.method === null)
        await read(service, `${base}/oauth/${encodeURIComponent(req.nativeLoginId)}/cancel`, {
          method: "POST",
        });
      else {
        const response = await service.request(
          `${base}/connect/oauth/${encodeURIComponent(req.nativeLoginId)}`,
          { method: "DELETE" },
        );
        if (response.status !== 204 && response.status !== 200 && response.status !== 404)
          throw Error("Unexpected OpenCode HTTP status " + response.status);
      }
      return { ...active.result, status: { kind: "cancelled" } };
    }
    const { observer } = req;
    const allowed = () => !observer.signal.aborted && observer.authorize();
    if (!allowed()) throw Error("Instance authority changed");
    if (flow.interaction !== "browser") throw Error("OpenCode sign-in opens a browser page");
    const target = await oauthIntegration(service);
    if (!target) throw Error("No OAuth integration");
    const base =
      `/api/integration/${encodeURIComponent(target.integration)}` +
      (target.method === null ? "/oauth" : "/connect/oauth");
    const reply = v.parse(
      connected,
      await read(service, base, {
        method: "POST",
        ...(target.method !== null && {
          body: JSON.stringify({ methodID: target.method, answer: target.answer }),
        }),
      }),
    );
    if (reply.data.mode === "code")
      throw Error("This OpenCode sign-in needs a pasted code, which this client cannot collect");
    if (!allowed()) throw Error("Instance authority changed");
    const nativeLoginId = reply.data.attemptID;
    const result: LoginResult = {
      ...flow,
      expiresAt: Number.isFinite(reply.data.time?.expires)
        ? Math.round(reply.data.time?.expires ?? flow.expiresAt)
        : flow.expiresAt,
      nativeLoginId,
      status: { kind: "browser", url: reply.data.url },
    };
    const stopped = new AbortController();
    const signal = AbortSignal.any([observer.signal, stopped.signal]);
    const closed = (async () => {
      try {
        while (!signal.aborted && Date.now() < result.expiresAt) {
          await delay(this.pollMs, undefined, { signal });
          const { data } = v.parse(
            attemptStatus,
            await read(service, base + "/" + encodeURIComponent(nativeLoginId)),
          );
          if (data.status === "pending") continue;
          if (!signal.aborted) observer.completed(nativeLoginId, data.status === "complete");
          return;
        }
      } catch {
        if (!signal.aborted) observer.disconnected();
      } finally {
        this.running.delete(flow.flowId);
      }
    })();
    observer.track(closed);
    this.running.set(flow.flowId, {
      result,
      integration: target,
      stop: () => stopped.abort(),
    });
    return result;
  }
}
const listed = v.object({
  id: NativeSessionIdSchema,
  title: v.optional(v.string()),
  location: v.object({ directory: v.string() }),
  time: v.optional(v.object({ created: v.optional(count), updated: v.optional(count) })),
});
export async function discover(
  service: OpenCodeService,
  request: NativeDiscoveryRequest,
  account: string,
  historySource: string,
): Promise<NativeDiscoveryPage> {
  const counts = { account, skipped: 0, scannedBytes: 0 };
  const session = (raw: v.InferOutput<typeof listed>) => ({
    nativeSessionId: raw.id,
    directory: raw.location.directory,
    historySource,
    title: raw.title || null,
    createdAt: raw.time?.created ?? null,
    updatedAt: raw.time?.updated ?? null,
  });
  if (request.session === null) {
    const cursor = request.cursor ? "&cursor=" + encodeURIComponent(request.cursor) : "";
    const raw = await read(
      service,
      "/api/session" + directoryQuery(request.canonicalDirectory) + cursor,
    );
    const body = v.parse(page, raw);
    counts.scannedBytes = JSON.stringify(raw).length;
    const sessions = body.data.flatMap((row) => {
      const parsed = v.safeParse(listed, row);
      if (!parsed.success || parsed.output.location.directory !== request.canonicalDirectory) {
        counts.skipped++;
        return [];
      }
      return [session(parsed.output)];
    });
    return { kind: "sessions", sessions, ...counts, next: body.cursor.next ?? null };
  }
  const base = "/api/session/" + encodeURIComponent(request.session);
  const info = v.parse(v.object({ data: listed }), await read(service, base));
  if (info.data.location.directory !== request.canonicalDirectory)
    throw Error("Session belongs to another directory");
  const raw = await read(
    service,
    base + "/message" + (request.cursor ? "?cursor=" + encodeURIComponent(request.cursor) : ""),
  );
  const body = v.parse(page, raw);
  counts.scannedBytes = JSON.stringify(raw).length;
  const messages = body.data.flatMap((value) => {
    const row = historyRow(value);
    const visible =
      row?.type === "user"
        ? row.text
        : row?.type === "assistant"
          ? row.parts
              ?.filter((part) => part.type === "text")
              .map((part) => part.text)
              .join("")
          : undefined;
    if (!row || visible === undefined) {
      if (!row) counts.skipped++;
      return [];
    }
    return [
      {
        id: row.id,
        role: row.type === "user" ? ("user" as const) : ("assistant" as const),
        text: visible,
        at: row.time?.created ?? null,
      },
    ];
  });
  return {
    kind: "messages",
    session: session(info.data),
    messages,
    ...counts,
    next: body.cursor.next ?? null,
  };
}
