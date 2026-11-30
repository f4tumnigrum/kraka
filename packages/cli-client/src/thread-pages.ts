import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import * as v from "valibot";
import {
  base64url,
  canonicalJson,
  EnvironmentIdSchema,
  HistoryAnchorIdSchema,
  ProjectIdSchema,
  RouteIdSchema,
  RouteSchema,
  ThreadPageQuerySchema,
  ThreadIdSchema,
  type HistoryRow,
  type HistoryPage,
} from "@kraka/protocol";
import {
  listConnection,
  formatThreadLink,
  parseThreadLink,
  sameEnvironmentIdentity,
  orderedCatalogRoutes,
  type ListReading,
} from "@kraka/client-runtime";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import { observeNativeThread, type InstalledThread } from "@kraka/client-runtime/native-thread";
import { DeviceRouteDirectory } from "./routes";
import { clientDeviceFile } from "./identity";
import { openDeviceCredentials } from "./pairing";
import { SqliteThreadCache } from "./thread-cache";

type Selection = "messages" | "activities";
const historyContinuationSchema = v.strictObject({
  anchor: v.nullable(HistoryAnchorIdSchema),
  environmentId: EnvironmentIdSchema,
  kind: v.picklist(["messages", "activities"]),
  threadId: ThreadIdSchema,
});

function parseHistoryContinuation(
  raw: string,
  expected: {
    environmentId: string;
    threadId: string;
    kind: Selection;
  },
) {
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = v.parse(historyContinuationSchema, JSON.parse(decoded));
    if (
      base64url(Buffer.from(canonicalJson(parsed))) !== raw ||
      parsed.environmentId !== expected.environmentId ||
      parsed.threadId !== expected.threadId ||
      parsed.kind !== expected.kind
    )
      throw Error("History continuation belongs to another query");
    return parsed.anchor;
  } catch {
    throw Error("Invalid or mismatched history continuation");
  }
}

function historyContinuation(
  environmentId: string,
  threadId: string,
  kind: Selection,
  anchor: HistoryPage["olderAnchor"],
) {
  if (!anchor) return null;
  return base64url(Buffer.from(canonicalJson({ anchor, environmentId, kind, threadId })));
}

function selectedRows(rows: readonly HistoryRow[], kind: Selection) {
  const selected: { row: HistoryRow; sourceThreadId: string }[] = [];
  for (const row of rows)
    if (kind === "messages" && row.objectType === "message")
      selected.push({ row, sourceThreadId: row.value.threadId });
    else if (kind === "activities" && row.objectType === "timelineItem")
      selected.push({ row, sourceThreadId: row.value.threadId });
  return selected.map(({ row, sourceThreadId }) => ({ ...row, sourceThreadId }));
}

export function threadArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      "device-dir": { type: "string" },
      endpoint: { type: "string" },
      environment: { type: "string" },
      project: { type: "string" },
      scope: { type: "string" },
      thread: { type: "string" },
      after: { type: "string" },
      kind: { type: "string" },
    },
  });
}

export function deviceDirectory(values: { "device-dir"?: string }) {
  return values["device-dir"] ?? process.env.KRAKA_DEVICE_DIR ?? dirname(clientDeviceFile());
}

function savedEndpoint(directory: DeviceRouteDirectory, environmentId: string) {
  const loaded = directory.load();
  if (loaded.kind !== "ready") throw Error("Cannot read saved environments");
  const environment = loaded.catalog.environments.find(
    (row) => row.environmentId === environmentId,
  );
  const route = environment && orderedCatalogRoutes(environment)[0];
  if (!environment?.pinnedIdentity || !route) throw Error("No saved route for this environment");
  return { environment, route };
}

function websocketEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function routeForEndpoint(endpoint: string, environmentId: string) {
  const url = new URL(endpoint);
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol) || url.username || url.password)
    throw Error("Invalid thread endpoint");
  if (url.protocol === "ws:") url.protocol = "http:";
  if (url.protocol === "wss:") url.protocol = "https:";
  return v.parse(RouteSchema, {
    id: v.parse(RouteIdSchema, `${environmentId}-cli`),
    environmentId,
    kind: "local",
    endpoint: url.origin,
    status: { kind: "untested" },
  });
}

export async function withThread<T>(
  environmentId: string,
  threadId: string,
  work: (
    client: ReturnType<typeof observeNativeThread>,
    installed: Awaited<ReturnType<typeof installedThread>>,
    cache: SqliteThreadCache,
  ) => Promise<T>,
  dir = dirname(clientDeviceFile()),
  endpoint?: string,
) {
  const device = await openDeviceCredentials(join(dir, "device.sqlite"));
  let cache: SqliteThreadCache | undefined,
    routeDirectory: DeviceRouteDirectory | undefined,
    client: ReturnType<typeof observeNativeThread> | undefined;
  try {
    const env = v.parse(EnvironmentIdSchema, environmentId),
      thread = v.parse(ThreadIdSchema, threadId),
      registration = device.load(env);
    if (registration?.kind !== "registered")
      throw Error("Device is not registered in this environment");
    let route: ReturnType<typeof routeForEndpoint>;
    if (endpoint) route = routeForEndpoint(endpoint, env);
    else {
      routeDirectory = new DeviceRouteDirectory(join(dir, "routes.sqlite"));
      const saved = savedEndpoint(routeDirectory, env);
      if (
        !saved.environment.pinnedIdentity ||
        !sameEnvironmentIdentity(saved.environment.pinnedIdentity, registration.identity)
      )
        throw Error("Saved environment identity does not match the device registration");
      route = saved.route;
    }
    cache = new SqliteThreadCache(
      join(dir, "threads.sqlite"),
      canonicalJson([env, registration.principal.id, thread]),
    );
    const installedResult = Promise.withResolvers<InstalledThread>();
    client = observeNativeThread({
      registration,
      sign: device.sign,
      route,
      threadId: thread,
      store: cache,
      installed: installedResult.resolve,
      failed: installedResult.reject,
    });
    const installed = installedThread(client, await installedResult.promise);
    return await work(client, installed, cache);
  } finally {
    client?.close();
    cache?.close();
    routeDirectory?.close();
    device.close();
  }
}

function installedThread(
  client: ReturnType<typeof observeNativeThread>,
  installed: InstalledThread,
) {
  const thread = installed.rows.find(
    (row) => row.objectType === "thread" && row.value.id === installed.threadId,
  );
  if (thread?.objectType !== "thread") throw Error("Thread is missing from its installed snapshot");
  return { thread, installed, client };
}

function printThreadPage(page: Awaited<ReturnType<ReturnType<typeof listConnection>["readPage"]>>) {
  return {
    rows: page.rows.map((row) => ({
      ...row,
      link: formatThreadLink({
        environmentId: page.verifiedAt.environmentId,
        threadId: row.summary.threadId,
      }),
    })),
    verifiedAt: page.verifiedAt,
    continuation: page.next,
  };
}

type ListValues = { endpoint?: string; project?: string };
/** Opens a signed list connection to one registered environment and waits for its first snapshot. */
export async function withListConnection<T>(
  environmentValue: string,
  dir: string,
  values: ListValues,
  work: (
    client: ReturnType<typeof listConnection>,
    target: { environmentId: v.InferOutput<typeof EnvironmentIdSchema>; projectId: string | null },
  ) => Promise<T>,
) {
  const environmentId = v.parse(EnvironmentIdSchema, environmentValue),
    device = await openDeviceCredentials(join(dir, "device.sqlite"));
  try {
    const registration = device.load(environmentId);
    if (registration?.kind !== "registered")
      throw Error("Device is not registered in this environment");
    let endpoint = values.endpoint ?? process.env.KRAKA_ENDPOINT;
    if (!endpoint) {
      const routeDirectory = new DeviceRouteDirectory(join(dir, "routes.sqlite"));
      try {
        const saved = savedEndpoint(routeDirectory, environmentId);
        if (
          !saved.environment.pinnedIdentity ||
          !sameEnvironmentIdentity(saved.environment.pinnedIdentity, registration.identity)
        )
          throw Error("Saved environment identity does not match the device registration");
        endpoint = saved.route.endpoint;
      } finally {
        routeDirectory.close();
      }
    }
    if (!endpoint) throw Error("Expected a saved route, --endpoint or KRAKA_ENDPOINT");
    endpoint = routeForEndpoint(endpoint, environmentId).endpoint;
    const projectValue = values.project ?? process.env.KRAKA_PROJECT,
      projectId = projectValue
        ? v.parse(ProjectIdSchema, projectValue)
        : registration.target.projectId;
    const nonce = base64url(crypto.getRandomValues(new Uint8Array(32))),
      url = new URL(websocketEndpoint(endpoint));
    url.search = new URLSearchParams({ nonce }).toString();
    const cache = new SqliteThreadCache(
      join(dir, "lists.sqlite"),
      canonicalJson([registration.identity.id, registration.principal.id]),
    );
    try {
      const ready = Promise.withResolvers<ListReading>(),
        // The installed daemon serves three kinds of connection on /ws and tells them apart by
        // subprotocol. Without one it answers as the device control connection, whose hello is
        // not a transport frame.
        socket = new WebSocket(url, "kraka.thread.v1");
      socket.binaryType = "arraybuffer";
      const encoder = new TextEncoder(),
        decoder = new TextDecoder("utf-8", { fatal: true });
      const client = listConnection({
        registration,
        cached: cache.read().scopes[canonicalJson({ kind: "list", projectId })]?.cursor ?? null,
        projectId,
        nonce,
        verify: verifyP256,
        sign: device.sign,
        uuid: () => crypto.randomUUID(),
        store: cache,
        read: () => cache.read(),
        installed: ready.resolve,
        fail: ready.reject,
        port: {
          utf8: {
            encode: (text) => encoder.encode(text),
            decode: (bytes) => decoder.decode(bytes),
          },
          now: () => performance.now(),
          write: (data) => {
            socket.send(data);
            return 1;
          },
        },
      });
      socket.onmessage = ({ data }) => {
        if (typeof data === "string") void client.input(data);
        else if (data instanceof ArrayBuffer) void client.input(new Uint8Array(data));
        else
          void data
            .arrayBuffer()
            .then((buffer: ArrayBuffer) => client.input(new Uint8Array(buffer)));
      };
      socket.onerror = () => ready.reject(Error("Thread list connection failed"));
      socket.onclose = (event) =>
        ready.reject(Error(`Thread list connection closed (code ${event.code})`));
      try {
        await ready.promise;
        return await work(client, { environmentId, projectId });
      } finally {
        client.close();
        socket.close();
      }
    } finally {
      cache.close();
    }
  } finally {
    device.close();
  }
}

export async function threadsListCli(args: string[]) {
  const { values } = threadArgs(args),
    dir = deviceDirectory(values);
  const envValue = values.environment ?? process.env.KRAKA_ENVIRONMENT;
  if (!envValue) throw Error("Expected --environment or KRAKA_ENVIRONMENT");
  const scope = values.scope ?? "recent";
  if (!["recent", "settled", "archived"].includes(scope))
    throw Error("Expected --scope recent, settled or archived");
  await withListConnection(envValue, dir, values, async (client, { projectId }) => {
    const query = v.parse(ThreadPageQuerySchema, { kind: scope, projectId });
    const page = await client.readPage(query, values.after ?? null);
    console.log(JSON.stringify(printThreadPage(page)));
  });
}

export async function threadsRelatedCli(args: string[]) {
  const { values } = threadArgs(args);
  const threadId = values.thread;
  if (!threadId) throw Error("Expected --thread ID");
  return withThread(
    values.environment ?? process.env.KRAKA_ENVIRONMENT ?? "",
    threadId,
    async (client) => {
      const query = { kind: "related" as const, threadId: v.parse(ThreadIdSchema, threadId) },
        receipt = await client.rpc("thread.readPage", {
          query,
          continuation: values.after ?? null,
        });
      if (receipt.kind !== "accepted" || receipt.result.kind !== "threadPage")
        throw Error(
          receipt.kind === "rejected" ? receipt.failure.kind : "Related threads unavailable",
        );
      console.log(JSON.stringify(printThreadPage(receipt.result.page)));
    },
    deviceDirectory(values),
    values.endpoint ?? process.env.KRAKA_ENDPOINT,
  );
}

export async function threadsHistoryCli(args: string[]) {
  const { values } = threadArgs(args);
  const threadId = values.thread;
  if (!threadId) throw Error("Expected --thread ID");
  const kind = values.kind ?? "messages";
  if (kind !== "messages" && kind !== "activities")
    throw Error("Expected --kind messages or activities");
  const environmentId = values.environment ?? process.env.KRAKA_ENVIRONMENT ?? "";
  return withThread(
    environmentId,
    threadId,
    async (client, initial) => {
      const snapshot = client.snapshot();
      if (
        kind === "activities" &&
        (snapshot.phase !== "sendable" ||
          !snapshot.authorization.features.includes("timelineItems"))
      ) {
        console.log(
          JSON.stringify({
            kind: "unsupported",
            complete: false,
            rows: [],
            verifiedAt: initial.installed.head,
            continuation: null,
          }),
        );
        return;
      }
      const anchor = values.after
        ? parseHistoryContinuation(values.after, { environmentId, threadId, kind })
        : null;
      const page = await client.history(anchor);
      const rows = anchor
        ? selectedRows(page.rows, kind)
        : [...selectedRows(initial.installed.rows, kind), ...selectedRows(page.rows, kind)];
      const continuation = historyContinuation(environmentId, threadId, kind, page.olderAnchor);
      console.log(
        JSON.stringify({
          kind: "historyPage",
          complete: continuation === null,
          rows,
          verifiedAt: page.verifiedAt,
          continuation,
        }),
      );
    },
    deviceDirectory(values),
    values.endpoint ?? process.env.KRAKA_ENDPOINT,
  );
}

export async function threadsRestoreCli(args: string[]) {
  const { values } = threadArgs(args);
  const threadId = values.thread;
  if (!threadId) throw Error("Expected --thread ID");
  const environmentId = values.environment ?? process.env.KRAKA_ENVIRONMENT ?? "";
  return withThread(
    environmentId,
    threadId,
    async (client, initial) => {
      const receipt = await client.rpc("thread.changeLifecycle", {
        threadId: initial.thread.value.id,
        baseVersion: initial.thread.value.version,
        change: { kind: "unarchive" },
      });
      console.log(JSON.stringify(receipt));
    },
    deviceDirectory(values),
    values.endpoint ?? process.env.KRAKA_ENDPOINT,
  );
}

export async function threadsOpenCli(args: string[]) {
  const { values, positionals } = threadArgs(args),
    link = positionals[0];
  if (!link) throw Error("Expected kraka://thread/<environment>/<thread>");
  const target = parseThreadLink(link);
  await withThread(
    target.environmentId,
    target.threadId,
    async (client, initial) => {
      const page = await client.history(null),
        rows = [
          ...selectedRows(initial.installed.rows, "messages"),
          ...selectedRows(initial.installed.rows, "activities"),
          ...page.rows.filter(
            (row) => row.objectType === "message" || row.objectType === "timelineItem",
          ),
        ];
      console.log(
        JSON.stringify({
          thread: initial.thread.value,
          rows,
          verifiedAt: page.verifiedAt,
          continuation: historyContinuation(
            target.environmentId,
            target.threadId,
            "messages",
            page.olderAnchor,
          ),
        }),
      );
    },
    deviceDirectory(values),
    values.endpoint ?? process.env.KRAKA_ENDPOINT,
  );
}
