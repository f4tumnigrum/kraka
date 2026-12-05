import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import {
  acceptFirstInput,
  readRound,
  registerProject,
  type EnvironmentStore,
} from "@kraka/environment";
import {
  CommandIdSchema,
  PrincipalIdSchema,
  PROTOCOL_FEATURES,
  type CommandReceipt,
} from "@kraka/protocol";
import {
  commandSocket,
  deviceSocket,
  localOwner,
  localOwnerState,
  ownerAccess,
} from "../../testing/local-writer";
import { startWriter } from "./writer-host";

const limit = 60_000;
function replayWriter() {
  const recording = parseReplayRecording(
    readFileSync(
      join(import.meta.dir, "../../../../fixtures/executors/codex/basic-turn.jsonl"),
      "utf8",
    ),
  );
  return {
    adapter: createReplayAdapter(recording),
    expectedText: recording.expectedText,
    modelId: recording.modelId,
  };
}
const id = () => crypto.randomUUID();
const content = { text: "x", references: [], attachments: [] };
type Receipt = CommandReceipt | { kind: "closed"; code: number };
type Side = {
  path: "local" | "device";
  environmentId: string;
  projectId: string;
  projectDirectory: string;
  threadId: string;
  roundId: string;
  attemptId: string;
  spare: string;
  send(method: string, payload: unknown): Promise<Receipt>;
};
type Seen = { rows?: Record<string, number>; dispatch?: boolean; sends?: string[] };
type Row = Seen & {
  method: string;
  minor?: number;
  payload(side: Side): unknown;
  answer: string;
  device?: Seen;
};

const registration = {
  expectedVersion: null,
  registration: {
    family: "replay",
    instanceId: "primary",
    enabled: true,
    displayName: "Primary",
    driver: {
      executable: null,
      endpoint: null,
      historyRoot: null,
      configurationRoot: null,
      variables: {},
    },
    credential: null,
    model: { id: "model-a", options: {} },
    permission: { ceiling: "open", selected: "edits" },
  },
};
const rows: Row[] = [
  {
    method: "round.stop",
    answer: "rejected invalidState",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, attemptId: s.attemptId }),
  },
  {
    method: "round.readStop",
    answer: "rejected notFound",
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, stopCommandId: "no-such-stop" }),
  },
  {
    method: "round.forceStop",
    answer: "rejected invalidState",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({
      threadId: s.threadId,
      roundId: s.roundId,
      attemptId: s.attemptId,
      stopCommandId: "no-such-stop",
    }),
  },
  {
    method: "round.forceStopStatus",
    answer: "rejected notFound",
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, forceCommandId: "no-such-force" }),
  },
  {
    method: "executor.configure",
    answer: "rejected unsupported",
    rows: { receipts: 1 },
    payload: () => registration,
  },
  {
    method: "executor.refresh",
    answer: "rejected notFound",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 1 } },
    payload: (s) => ({ projectId: s.projectId, instanceId: "primary" }),
  },
  {
    method: "project.register",
    answer: "accepted projectRegistered",
    rows: { projects: 1, receipts: 1 },
    payload: (s) => ({ realPath: s.spare }),
  },
  {
    method: "settings.read",
    answer: "accepted settingRead",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 1 } },
    minor: 2,
    payload: (s) => ({
      field: "directoryMode",
      target: { kind: "project", environmentId: s.environmentId, projectId: s.projectId },
      checkout: null,
    }),
  },
  {
    method: "settings.write",
    answer: "accepted settingSaved",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 1 } },
    minor: 2,
    payload: (s) => ({
      field: "directoryMode",
      target: { kind: "project", environmentId: s.environmentId, projectId: s.projectId },
      checkout: null,
      baseVersion: "0",
      change: { kind: "absent" },
    }),
  },
  {
    method: "thread.start",
    answer: "accepted threadStarted",
    rows: {
      deliveries: 1,
      list_attempts: 1,
      list_sources: 1,
      messages: 1,
      receipts: 1,
      rounds: 1,
      sync_rows: 3,
      threads: 1,
    },
    dispatch: true,
    device: { rows: { "access.objects": 1 } },
    payload: (s) => ({ projectId: s.projectId, worktreeId: null, content }),
  },
  {
    method: "thread.rename",
    answer: "accepted threadRenamed",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, title: "renamed" }),
  },
  {
    method: "worktree.prepare",
    answer: "rejected invalidState",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 1 } },
    payload: (s) => ({ projectId: s.projectId, worktreeId: id(), branch: null, baseRef: "HEAD" }),
  },
  {
    method: "worktree.prepareFromCheckout",
    answer: "rejected notFound",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 1 } },
    payload: (s) => ({
      projectId: s.projectId,
      worktreeId: id(),
      branch: null,
      baseRef: null,
      source: { worktreeId: "no-such-worktree", generation: "1" },
    }),
  },
  {
    method: "worktree.retrySetup",
    answer: "rejected notFound",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 1 } },
    payload: (s) => ({
      projectId: s.projectId,
      threadId: s.threadId,
      worktreeId: "no-such-worktree",
      generation: "1",
      previousAttemptId: "no-such-attempt",
    }),
  },
  {
    method: "thread.readHistory",
    answer: "accepted historyReadStarted",
    sends: ["history.page"],
    device: { rows: { sync_anchors: 1, "access.objects": 2 }, sends: ["subscription.ended"] },
    payload: (s) => ({ threadId: s.threadId, anchor: null, streamId: 1 }),
  },
  {
    method: "subscription.openThread",
    answer: "accepted subscriptionOpened",
    sends: ["subscription.begin", "subscription.page", "subscription.seal"],
    device: {
      rows: { "access.objects": 2 },
      sends: ["subscription.begin", "data:bytes", "subscription.seal"],
    },
    payload: (s) => ({
      subscriptionId: id(),
      streamId: 1,
      threadId: s.threadId,
      knownWindow: [],
      after: null,
      recheckTodos: [],
    }),
  },
  {
    method: "subscription.pageSaved",
    answer: "rejected notFound",
    payload: () => ({ subscriptionId: "no-such-subscription", passId: "pass", pageNumber: 0 }),
  },
  {
    method: "subscription.installed",
    answer: "rejected notFound",
    payload: (s) => ({
      subscriptionId: "no-such-subscription",
      passId: "pass",
      cursor: {
        environmentId: s.environmentId,
        databaseGeneration: "1",
        visibilityGeneration: "1",
        scope: { kind: "thread", threadId: s.threadId },
        shapeVersion: 1,
        through: "0",
      },
    }),
  },
  {
    method: "subscription.close",
    answer: "rejected notFound",
    payload: () => ({ subscriptionId: "no-such-subscription" }),
  },
  {
    method: "input.send",
    answer: "accepted inputScheduled",
    rows: {
      deliveries: 1,
      list_attempts: 1,
      messages: 1,
      queues: 1,
      receipts: 1,
      rounds: 1,
      sync_rows: 2,
    },
    dispatch: true,
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, content }),
  },
  {
    method: "input.steer",
    answer: "rejected invalidState",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({
      threadId: s.threadId,
      attemptId: s.attemptId,
      mode: "queueNext",
      content,
    }),
  },
  {
    method: "input.releaseQueue",
    answer: "accepted actionAccepted",
    rows: { receipts: 1 },
    dispatch: true,
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId }),
  },
  {
    method: "input.resendUnknown",
    answer: "rejected invalidState",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, attemptId: s.attemptId }),
  },
  {
    method: "input.dropUnknown",
    answer: "rejected invalidState",
    rows: { receipts: 1 },
    device: { rows: { "access.objects": 2 } },
    payload: (s) => ({ threadId: s.threadId, attemptId: s.attemptId }),
  },
  {
    method: "input.editQueued",
    answer: "accepted queueUpdated",
    rows: { queues: 1, receipts: 1 },
    dispatch: true,
    device: { rows: { "access.objects": 2 }, dispatch: false },
    payload: (s) => ({ threadId: s.threadId, roundId: s.roundId, baseVersion: "1", content }),
  },
  {
    method: "input.cancelQueued",
    answer: "accepted queueUpdated",
    rows: { queues: 1, receipts: 1 },
    dispatch: true,
    device: { rows: { "access.objects": 2 }, dispatch: false },
    payload: (s) => ({ threadId: s.threadId, roundId: s.roundId, baseVersion: "1" }),
  },
  {
    method: "input.reorderQueue",
    answer: "accepted queueUpdated",
    rows: { queues: 1, receipts: 1 },
    dispatch: true,
    device: { rows: { "access.objects": 2 }, dispatch: false },
    payload: (s) => ({ threadId: s.threadId, baseVersion: "1", roundIds: [s.roundId] }),
  },
];

type Seeded = Omit<Side, "send">;
type Left = { state: ReturnType<typeof localOwnerState>; seeded: Record<Side["path"], Seeded> };
async function pair(minor: number, left?: Left) {
  const state = left?.state ?? localOwnerState();
  const access = await ownerAccess(state.directory, state.privateKey);
  let store: EnvironmentStore | undefined;
  const dispatched: string[] = [];
  const held: ReturnType<typeof Promise.withResolvers<void>>[] = [];
  const writer = await startWriter(state.directory, replayWriter(), {
    options: { accessHost: access.host },
    probe: {
      opened(opened) {
        store = opened;
      },
      beforeDispatch(thread) {
        dispatched.push(thread);
        const gate = Promise.withResolvers<void>();
        held.push(gate);
        return gate.promise;
      },
    },
  });
  if (writer.kind !== "ready" || !store) throw Error("Writer unavailable");
  const db = store.db;
  const environmentId = store.writer.environmentId;
  function seed(path: Side["path"], principal: string): Seeded {
    if (left) return left.seeded[path];
    if (!store) throw Error("Missing store");
    const actor = { id: v.parse(PrincipalIdSchema, principal), environmentId, allows: () => true };
    const projectDirectory = join(state.directory, `${path}-project`);
    const spare = join(state.directory, `${path}-spare`);
    mkdirSync(projectDirectory);
    mkdirSync(spare);
    writeFileSync(join(projectDirectory, "file.txt"), "text\n");
    const project = registerProject({
      transaction: store,
      environmentId,
      actor,
      realPath: projectDirectory,
      commandId: v.parse(CommandIdSchema, id()),
    });
    if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
      throw Error("Missing project");
    const started = acceptFirstInput({
      transaction: store,
      verifiedActor: actor,
      commandId: v.parse(CommandIdSchema, id()),
      threadStart: { projectId: project.result.project.id, worktreeId: null, content },
    });
    if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
      throw Error("Missing thread");
    const { threadId, roundId, attemptId } = started.result;
    return {
      path,
      environmentId,
      projectId: project.result.project.id,
      projectDirectory,
      threadId,
      roundId,
      attemptId,
      spare,
    };
  }
  const local = await commandSocket(writer.instance.endpoint, state.privateKey);
  const origin = new URL(writer.instance.endpoint.replace(/^ws/, "http")).origin;
  const device = await deviceSocket(origin, state.privateKey, minor, PROTOCOL_FEATURES);
  const seeded = { local: seed("local", localOwner), device: seed("device", access.owner.id) };
  const sides: [Side, { others: unknown[] }][] = [
    [{ ...seeded.local, send: (m, p) => local.send(m, p, minor) }, { others: local.others }],
    [{ ...seeded.device, send: (m, p) => device.send(m, p) }, { others: device.others }],
  ];
  const databases = [
    ["", db],
    ["access.", access.host.store.db],
  ] as const;
  const tables = databases.flatMap(([prefix, database]) =>
    database
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'search_%' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => [prefix + row.name, database, row.name] as const),
  );
  const counts = (): Record<string, number> =>
    Object.fromEntries(
      tables.map(([label, database, name]) => [
        label,
        database.query<{ n: number }, []>(`SELECT count(*) AS n FROM "${name}"`).get()?.n ?? 0,
      ]),
    );
  return {
    sides,
    state,
    store,
    counts,
    dispatched,
    dispatch() {
      for (const gate of held.splice(0)) gate.resolve();
    },
    async close(keep = false): Promise<Left> {
      local.close();
      device.close();
      const report = console.error;
      console.error = () => {};
      try {
        const closing = writer.close();
        for (const gate of held) gate.reject(Error("released at the end of the case"));
        await closing;
      } finally {
        console.error = report;
        access.host.close();
        if (!keep) rmSync(state.directory, { recursive: true, force: true });
      }
      return { state, seeded };
    },
  };
}

function normalized(value: unknown, names: Map<string, string>): unknown {
  if (typeof value === "string") {
    let text = value;
    for (const [actual, name] of names) text = text.split(actual).join(`<${name}>`);
    return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>");
  }
  if (typeof value === "number") return value > 1e12 ? "<time>" : value;
  if (Array.isArray(value)) return value.map((item) => normalized(item, names));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalized(item, names)]),
    );
  return value;
}
const turn = () => new Promise<void>((done) => setTimeout(done, 0));
type Kind = { kind: string };
type Observed = {
  receipt: unknown;
  rows: Record<string, number>;
  dispatched: unknown[];
  alsoSent: string[];
};

async function observe(row: Row) {
  const f = await pair(row.minor ?? 1);
  try {
    const seen: Partial<Record<Side["path"], Observed>> = {};
    for (const [side, socket] of f.sides) {
      const names = new Map<string, string>([
        [side.projectDirectory, "project"],
        [side.spare, "spare"],
        [f.state.directory, "state"],
        [side.environmentId, "environment"],
        [side.projectId, "projectId"],
        [side.threadId, "threadId"],
        [side.roundId, "roundId"],
        [side.attemptId, "attemptId"],
      ]);
      const payload = await row.payload(side);
      const before = f.counts(),
        dispatchedBefore = f.dispatched.length;
      socket.others.length = 0;
      const receipt = await side.send(row.method, payload);
      await turn();
      await turn();
      const after = f.counts();
      const { commandId: _, ...answer } = receipt as CommandReceipt & { commandId?: string };
      seen[side.path] = {
        receipt: normalized(answer, names),
        rows: Object.fromEntries(
          Object.entries(after).flatMap(([table, n]) =>
            n === before[table] ? [] : [[table, n - (before[table] ?? 0)]],
          ),
        ),
        dispatched: f.dispatched.slice(dispatchedBefore).map((thread) => normalized(thread, names)),
        alsoSent: socket.others.map((message) =>
          typeof message === "string" ? message : String((message as Kind).kind),
        ),
      };
    }
    return seen;
  } finally {
    await f.close();
  }
}

for (const row of rows)
  test(
    `${row.method}: the command socket and a device connection`,
    async () => {
      const seen = await observe(row);
      const answer = (side: Observed) => {
        const receipt = side.receipt as { kind: string; result?: Kind; failure?: Kind };
        return `${receipt.kind} ${(receipt.result ?? receipt.failure)?.kind ?? ""}`;
      };
      const local = seen.local,
        device = seen.device;
      if (!local || !device) throw Error("Missing a side");
      expect(device.receipt).toEqual(local.receipt);
      expect(answer(local)).toBe(row.answer);
      expect({
        rows: local.rows,
        dispatch: local.dispatched.length > 0,
        sends: local.alsoSent,
      }).toEqual({ rows: row.rows ?? {}, dispatch: row.dispatch ?? false, sends: row.sends ?? [] });
      expect({
        rows: device.rows,
        dispatch: device.dispatched.length > 0,
        sends: device.alsoSent,
      }).toEqual({
        rows: { ...row.rows, ...row.device?.rows },
        dispatch: row.device?.dispatch ?? row.dispatch ?? false,
        sends: row.device?.sends ?? row.sends ?? [],
      });
    },
    limit,
  );

test("the cases are the twenty-seven methods the command socket takes, each once", () => {
  expect(new Set(rows.map((row) => row.method)).size).toBe(27);
  expect(rows).toHaveLength(27);
}, 5000);

test(
  "cancelling a held queue head after a restart, over the command socket and a device connection",
  async () => {
    const first = await pair(1);
    const second: Record<string, string> = {};
    for (const [side] of first.sides) {
      const receipt = await side.send("input.send", { threadId: side.threadId, content });
      if (receipt.kind !== "accepted" || receipt.result.kind !== "inputScheduled")
        throw Error("The second input was not queued");
      second[side.path] = receipt.result.roundId;
    }
    const restarted = await pair(1, await first.close(true));
    try {
      const phase = (roundId: string | undefined) => {
        const round = roundId && readRound(restarted.store.db, roundId);
        if (!round) return "missing";
        const { kind } = round.attempt.phase;
        return "gate" in round.attempt.phase ? `${kind} ${round.attempt.phase.gate}` : kind;
      };
      const seen: Record<string, unknown> = {};
      for (const [side] of restarted.sides) {
        const before = [phase(side.roundId), phase(second[side.path])];
        const asked = restarted.dispatched.length;
        const receipt = await side.send("input.cancelQueued", {
          threadId: side.threadId,
          roundId: side.roundId,
          baseVersion: readRound(restarted.store.db, side.roundId)?.version,
        });
        await turn();
        await turn();
        const dispatchAsked = restarted.dispatched.length > asked;
        const after = [phase(side.roundId), phase(second[side.path])];
        restarted.dispatch();
        for (let wait = 0; wait < 5; wait++) await turn();
        seen[side.path] = {
          before,
          answer:
            receipt.kind === "accepted" ? `accepted ${receipt.result.kind}` : `${receipt.kind}`,
          dispatchAsked,
          after,
          afterDispatch: phase(second[side.path]),
        };
      }
      const held = {
        before: ["filed held", "filed held"],
        answer: "accepted queueUpdated",
        after: ["notDelivered", "filed held"],
        afterDispatch: "filed held",
      };
      expect(seen).toEqual({
        local: { ...held, dispatchAsked: true },
        device: { ...held, dispatchAsked: false },
      });
    } finally {
      await restarted.close();
    }
  },
  limit,
);

test(
  "cancelling an eligible queue head while its dispatch waits, over both",
  async () => {
    const f = await pair(1);
    try {
      const phase = (roundId: string | undefined) => {
        const round = roundId && readRound(f.store.db, roundId);
        if (!round) return "missing";
        const { kind } = round.attempt.phase;
        return "gate" in round.attempt.phase ? `${kind} ${round.attempt.phase.gate}` : kind;
      };
      const seen: Record<string, unknown> = {};
      for (const [side] of f.sides) {
        const queued = await side.send("input.send", { threadId: side.threadId, content });
        if (queued.kind !== "accepted" || queued.result.kind !== "inputScheduled")
          throw Error("The second input was not queued");
        const second = queued.result.roundId;
        await turn();
        await turn();
        const asked = f.dispatched.length;
        const before = [phase(side.roundId), phase(second)];
        const receipt = await side.send("input.cancelQueued", {
          threadId: side.threadId,
          roundId: side.roundId,
          baseVersion: readRound(f.store.db, side.roundId)?.version,
        });
        await turn();
        await turn();
        const dispatchAsked = f.dispatched.length > asked;
        f.dispatch();
        for (let wait = 0; wait < 20 && phase(second) === "filed eligible"; wait++) await turn();
        seen[side.path] = {
          before,
          answer: receipt.kind === "accepted" ? `accepted ${receipt.result.kind}` : receipt.kind,
          dispatchAsked,
          secondLeftTheQueue: phase(second) !== "filed eligible",
        };
      }
      const moved = {
        before: ["filed eligible", "filed eligible"],
        answer: "accepted queueUpdated",
        dispatchAsked: false,
        secondLeftTheQueue: true,
      };
      expect(seen).toEqual({ local: moved, device: moved });
    } finally {
      await f.close();
    }
  },
  limit,
);
