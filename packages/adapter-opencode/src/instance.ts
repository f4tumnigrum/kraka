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

/** Chat models for one directory, with the variants each one actually offers. */
export async function listModels(
  service: OpenCodeService,
  directory: string,
  now: number,
): Promise<NonNullable<FamilyProbe["models"]>> {
  const { data } = v.parse(
    modelList,
    await read(service, "/api/model" + directoryQuery(directory)),
  );
  return {
    checkedAt: now,
    models: data.map((model, index) => ({
      id: model.id,
      displayName: model.name ?? model.id,
      slug: model.id,
      isDefault: index === 0,
      ...(!model.enabled || (model.status && model.status !== "active")
        ? { unavailableReason: model.enabled ? "Model status is " + model.status : "Disabled" }
        : {}),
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
/**
 * A saved active credential shows that the service holds one. Only its label and integration are
 * read: the list can carry the secret itself, which never leaves this function.
 */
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
      return parsed.success && parsed.output.active ? [parsed.output] : [];
    });
    const [only, ...others] = active;
    if (!only) return { status: { state: "no", verifiedAt: now }, account: null };
    return {
      status: { state: "yes", verifiedAt: now },
      // Two active credentials do not name one account.
      account: others.length
        ? null
        : (only.integrationID ?? "opencode") + ":" + (only.label ?? only.id),
    };
  } catch {
    return { status: { state: "unknown", verifiedAt: now }, account: null };
  }
}
const integration = v.object({
  id: text,
  oauth: v.optional(v.boolean()),
  connected: v.optional(v.boolean()),
});
export async function oauthIntegration(service: OpenCodeService) {
  const { data } = v.parse(
    v.object({ data: v.array(v.unknown()) }),
    await read(service, "/api/integration"),
  );
  for (const raw of data) {
    const parsed = v.safeParse(integration, raw);
    if (parsed.success && parsed.output.oauth) return parsed.output.id;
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
const limits = v.object({
  data: v.nullable(v.object({ workspace: v.object({ id: text }), windows: v.array(v.unknown()) })),
});
export const quotaAccount = (workspace: string) =>
  "workspace:" + new Bun.CryptoHasher("sha256").update(workspace).digest("hex").slice(0, 16);
/** The Console workspace's rolling, weekly and monthly windows. Null without a workspace. */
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
  for (const raw of data.windows) {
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
      // The service states each reset as milliseconds from this reading.
      resetAt: m.resetsInMs === undefined ? null : now + m.resetsInMs,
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
    time: v.optional(v.object({ expires: v.optional(count) })),
  }),
});
const connected = v.object({
  data: v.object({
    attemptID: text,
    url: v.pipe(text, v.url()),
    time: v.optional(v.object({ expires: v.optional(count) })),
  }),
});
/** OAuth attempts started through this instance, each polled until the service settles it. */
export class OpenCodeLogins {
  private readonly running = new Map<
    string,
    { result: LoginResult; integration: string; stop: () => void }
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
      await read(
        service,
        `/api/integration/${encodeURIComponent(active.integration)}/oauth/${encodeURIComponent(req.nativeLoginId)}/cancel`,
        { method: "POST" },
      );
      return { ...active.result, status: { kind: "cancelled" } };
    }
    const { observer } = req;
    const allowed = () => !observer.signal.aborted && observer.authorize();
    if (!allowed()) throw Error("Instance authority changed");
    if (flow.interaction !== "browser") throw Error("OpenCode sign-in opens a browser page");
    const integrationId = await oauthIntegration(service);
    if (!integrationId) throw Error("No OAuth integration");
    const base = `/api/integration/${encodeURIComponent(integrationId)}/oauth`;
    const reply = v.parse(connected, await read(service, base, { method: "POST" }));
    if (!allowed()) throw Error("Instance authority changed");
    const nativeLoginId = reply.data.attemptID;
    const result: LoginResult = {
      ...flow,
      // The provider's own expiry wins. Without one the flow keeps the ten minutes it was given.
      expiresAt: reply.data.time?.expires ?? flow.expiresAt,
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
          // The callback only says the attempt ended. The account is verified separately.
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
      integration: integrationId,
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
/** Lists the sessions of one directory, or pages one session's visible messages. */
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
