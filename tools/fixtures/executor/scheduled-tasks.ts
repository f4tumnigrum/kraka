import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { openReceiptReader, readReceipt } from "@kraka/environment";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  ScheduledTasksChangedSchema,
  ScheduledTriggerSchema,
  SubscriptionIdSchema,
  type CommandReceipt,
  type ProjectId,
  type RequestResult,
  type Round,
  type SignedRequest,
  type SyncPosition,
  type ThreadId,
} from "@kraka/protocol";
import {
  activeTasks,
  emptyTaskView,
  installTaskPage,
  noteTaskChange,
  owedTaskRead,
  type ScheduledTaskView,
} from "@kraka/client-runtime";
import { SqliteThreadCache } from "@kraka/cli-client";
import { accepted, startWriterFixture } from "../common/writer-fixture";
import { waitFile } from "../common/file-signal";
import { repositoryRoot } from "../shared/repository";
import { observation } from "../common/observation";
import { startPairedProject, type Client } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { terminate, within, withState } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import { taskPeerModel, taskPeerVariable } from "./scheduled-task-family";
import { connectReplica } from "../common/thread-resume";
import { boundaryFile, clockFile } from "../writer/writer-scenarios/scheduled-tasks-scenario";

export const taskInstance = v.parse(ExecutorInstanceIdSchema, "task-peer");
export const taskModel = taskPeerModel;
export const taskPrompt = "Check the build and report what changed.";
const waitMs = 20_000;
const scan = v.object({
  event: v.literal("scanFinished"),
  bootId: v.string(),
  utcMs: v.number(),
  results: v.array(v.object({ taskId: v.string(), dueAt: v.number(), outcome: v.string() })),
});
type Scan = v.InferOutput<typeof scan>;
const delivered = v.object({
  event: v.literal("delivered"),
  attemptId: v.string(),
  deliveryId: v.string(),
  messageId: v.string(),
  sessionId: v.string(),
  text: v.string(),
  root: v.string(),
});
const snapshot = v.object({
  position: v.string(),
  triggerKeys: v.array(v.string()),
  queueEntries: v.number(),
  roundIds: v.array(v.string()),
  deliveryIds: v.array(v.string()),
});
const boundary = v.object({
  bootId: v.string(),
  boundary: v.string(),
  slot: v.object({ taskId: v.string(), scheduleRevision: v.string(), dueAt: v.number() }),
  trigger: v.optional(ScheduledTriggerSchema),
});
type ScheduleMethod = Extract<SignedRequest["method"], `schedule.${string}`>;

/** The test's own native peer. It survives daemon exits and keeps a ledger of what it was sent. */
async function startPeer(dir: string) {
  const ledger = join(dir, "task-peer.jsonl");
  const ready = Promise.withResolvers<string>();
  const deliveries = new Journal<v.InferOutput<typeof delivered>>();
  const replies = new Map<
    string,
    ReturnType<typeof Promise.withResolvers<Record<string, unknown>>>
  >();
  const child = Bun.spawn(
    [
      process.execPath,
      join(repositoryRoot, "tools/fixtures/executor/scheduled-task-peer.ts"),
      ledger,
    ],
    {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "inherit",
      ipc(message: unknown) {
        const row = v.parse(v.looseObject({}), message);
        if (row.event === "ready") ready.resolve(String(row.origin));
        else if (row.event === "delivered") deliveries.push(v.parse(delivered, row));
        else if (typeof row.reply === "string") replies.get(row.reply)?.resolve(row);
      },
    },
  );
  void child.exited.then((code) => {
    const error = Error("Task peer exited: " + (child.signalCode ?? code));
    ready.reject(error);
    for (const waiter of replies.values()) waiter.reject(error);
  });
  void ready.promise.catch(() => {});
  async function control(op: string, deliveryId?: string, at?: number) {
    const id = crypto.randomUUID(),
      waiter = Promise.withResolvers<Record<string, unknown>>();
    replies.set(id, waiter);
    try {
      child.send({ id, op, ...(deliveryId ? { deliveryId } : {}), ...(at ? { at } : {}) });
      const reply = await within(waiter.promise, waitMs, `Task peer ${op} ${deliveryId ?? ""}`);
      if (reply.error) throw Error(String(reply.error));
      return reply;
    } finally {
      replies.delete(id);
    }
  }
  try {
    const origin = await within(ready.promise, waitMs, "Task peer ready");
    return {
      origin,
      deliveries,
      /** Resolves once the peer has been handed this delivery. Its root then waits to be started. */
      async delivered(deliveryId: string) {
        return deliveries
          .until((row) => row.deliveryId === deliveryId, 0, waitMs)
          .catch((cause) => {
            throw Error(
              `The peer was not handed delivery ${deliveryId}; it holds ${JSON.stringify(deliveries.items.map((row) => row.deliveryId))}`,
              { cause },
            );
          });
      },
      start: (deliveryId: string, at: number) => control("start", deliveryId, at),
      finish: (deliveryId: string, at: number) => control("finish", deliveryId, at),
      fail: (deliveryId: string, at: number) => control("fail", deliveryId, at),
      /** Shows a running item under the root and returns the peer's ID for it. */
      async background(deliveryId: string) {
        return v.parse(v.string(), (await control("background", deliveryId)).itemId);
      },
      async roots() {
        const reply = await control("roots");
        return v.parse(
          v.array(v.object({ root: v.string(), deliveryId: v.string() })),
          reply.roots,
        );
      },
      /** The peer's own record: one line per delivery it accepted and per step it was told to take. */
      ledger: () =>
        existsSync(ledger)
          ? readFileSync(ledger, "utf8")
              .split("\n")
              .filter(Boolean)
              .map((line) => v.parse(v.looseObject({ step: v.string() }), JSON.parse(line)))
          : [],
      close: () => terminate(child),
    };
  } catch (error) {
    await terminate(child);
    throw error;
  }
}

async function setup(dir: string, startAt: number, zone: string) {
  const peer = await startPeer(dir);
  let pair: Awaited<ReturnType<typeof startPairedProject>> | undefined;
  type Daemon = Awaited<ReturnType<typeof startWriterFixture>>;
  type Replica = Awaited<ReturnType<typeof connectReplica>>;
  let daemon: Daemon | undefined;
  const caches: SqliteThreadCache[] = [];
  const replicas = new Set<Replica>();
  const scans = new Journal<Scan>();
  const replies = new Map<
    string,
    ReturnType<typeof Promise.withResolvers<Record<string, unknown>>>
  >();
  let clock = startAt;
  async function close() {
    const failures: unknown[] = [];
    const attempt = async (step: () => unknown) => {
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    };
    // Client streams first, then the owned processes, then the stores that kept files open.
    await attempt(() => Promise.all([...replicas].map((replica) => replica.close())));
    replicas.clear();
    if (daemon) await attempt(() => daemon?.close());
    daemon = undefined;
    for (const cache of caches.splice(0)) await attempt(() => cache.close());
    if (pair) await attempt(() => pair?.close());
    await attempt(() => peer.close());
    if (failures.length) throw new AggregateError(failures, "Scheduled task fixture cleanup");
  }
  try {
    const paired = await startPairedProject({
      stateDir: dir,
      projectId: "bootstrap",
      requests: [["thread.view"]],
    });
    pair = paired;
    const host = join(paired.stateDir, "host");
    const viewer = paired.clients[0];
    if (!viewer) throw Error("Missing the view-only device");
    function current() {
      if (!daemon) throw Error("The daemon is not running");
      return daemon;
    }
    /** Starts the writer on the saved state and returns after its recovery and first check. */
    async function boot(holdDispatch = false) {
      if (daemon) throw Error("The daemon is already running");
      writeFileSync(clockFile(host), JSON.stringify({ wall: clock, zone, holdDispatch }));
      const since = scans.items.length;
      const next = await startWriterFixture({
        stateDir: host,
        projectDirectory: join(dir, "project"),
        adapter: "replay",
        point: "scheduled-tasks",
        ipc(message) {
          const row = v.safeParse(v.looseObject({}), message);
          if (!row.success) return;
          const finished = v.safeParse(scan, row.output);
          if (finished.success) scans.push(finished.output);
          else if (typeof row.output.reply === "string")
            replies.get(row.output.reply)?.resolve(row.output);
        },
      });
      daemon = next;
      const bootId = next.instance.instanceId;
      const first = await scans
        .until((row) => row.bootId === bootId, since, waitMs)
        .catch((cause) => {
          throw Error(
            `Boot ${bootId} did not finish recovery and its first check; daemon stderr: ${next.stderrTail().trim() || "(empty)"}`,
            { cause },
          );
        });
      return { bootId, first, project: next.project };
    }
    async function control(command: object, label: string) {
      const id = crypto.randomUUID(),
        waiter = Promise.withResolvers<Record<string, unknown>>();
      replies.set(id, waiter);
      try {
        current().child.send({ id, command });
        const reply = await within(waiter.promise, waitMs, label);
        if (reply.error) throw Error(String(reply.error));
        return reply;
      } finally {
        replies.delete(id);
      }
    }
    const { project } = await boot();
    // The owner manages. The second device may only look at this project and its threads.
    await paired.host.control("project", { projectId: project.id, threadId: crypto.randomUUID() });
    accepted(
      await paired.owner.request({
        commandId: commandId(),
        method: "access.grant",
        payload: {
          principalId: viewer.principal.id,
          target: { kind: "project", projectId: project.id },
          permission: "thread.view",
          modeCeiling: "ask",
          inheritance: "children",
        },
      }),
      "accessChanged",
    );
    /** One signed connection of a device, with the installed view of its task subscription. */
    async function connect(device: Client, name: string) {
      const cache = new SqliteThreadCache(join(dir, `${name}-${crypto.randomUUID()}.sqlite`), name);
      caches.push(cache);
      let view: ScheduledTaskView = emptyTaskView;
      const installs = observation();
      let subscribed: ProjectId | null | undefined;
      let reading = false;
      let failure: unknown;
      const socket = await connectReplica(current().endpoint, paired.identity, device, cache, {
        minor: 2,
        received(kind, message) {
          if (kind !== "schedule.changed") return;
          view = noteTaskChange(view, v.parse(ScheduledTasksChangedSchema, message));
          void read();
        },
      });
      replicas.add(socket);
      const rpc = (
        method:
          | ScheduleMethod
          | "executor.configure"
          | "executor.refresh"
          | "thread.start"
          | "input.send"
          | "input.resendUnknown",
        payload: object,
        id = commandId(),
      ) =>
        socket.client.rpc(method, payload, id).catch((cause) => {
          throw Error(
            `${name} lost ${method}; daemon stderr: ${daemon?.stderrTail().trim() || "(empty)"}`,
            { cause },
          );
        });
      /** Reads every change after the installed position. One read runs at a time. */
      async function read() {
        if (reading) return;
        reading = true;
        try {
          for (;;) {
            const after = owedTaskRead(view);
            if (after === null || subscribed === undefined) return;
            const page = accepted(
              await rpc("schedule.list", { projectId: subscribed, after }),
              "scheduledTaskPage",
            );
            view = installTaskPage(view, page);
            installs.changed();
          }
        } catch (error) {
          failure = error;
          installs.changed();
        } finally {
          reading = false;
        }
      }
      const until = (predicate: () => boolean, label: string) =>
        installs
          .until(
            () => {
              if (failure) throw failure;
              return predicate();
            },
            label,
            waitMs,
          )
          .catch((cause) => {
            throw Error(
              `${name} waited for ${label}; installed position ${view.position}, announced ${view.announced}, tasks ${JSON.stringify([...view.tasks.values()].map((task) => [task.title, task.state, task.nextDueAt, task.lastResult]))}; daemon stderr: ${daemon?.stderrTail().trim() || "(empty)"}`,
              { cause },
            );
          });
      const rounds = () =>
        Object.values(cache.read().rows)
          .flatMap((entry) => (entry.row?.objectType === "round" ? [entry.row.value] : []))
          .sort((a, b) => Number(BigInt(a.place) - BigInt(b.place)));
      return {
        name,
        rpc,
        get view() {
          return view;
        },
        active: () => activeTasks(view),
        task(id: string) {
          const task = view.tasks.get(id);
          if (!task) throw Error(`${name} has not installed task ${id}`);
          return task;
        },
        triggers: (taskId: string) =>
          [...view.triggers.values()].filter((trigger) => trigger.taskId === taskId),
        /** Opens the task subscription. Notices that arrive before its first page are kept. */
        async subscribe(projectId: ProjectId | null) {
          const page = accepted(
            await rpc("schedule.subscribe", {
              subscriptionId: v.parse(SubscriptionIdSchema, crypto.randomUUID()),
              projectId,
            }),
            "scheduledTaskPage",
          );
          subscribed = projectId;
          view = installTaskPage(view, page);
          installs.changed();
          void read();
          return page;
        },
        /** Resolves once this device has installed everything up to the given position. */
        at: (position: SyncPosition) =>
          until(
            () => view.position !== null && BigInt(view.position) >= BigInt(position),
            "task position " + position,
          ),
        until,
        /** Opens the thread itself, as a client does to follow a round and its activity. */
        async thread(threadId: ThreadId) {
          const opened = await socket.client.open(threadId, null);
          accepted(await opened.receipt, "subscriptionOpened");
          const settled = (predicate: (rows: Round[]) => boolean, label: string) =>
            socket
              .until(() => predicate(rounds()), label, waitMs)
              .catch((cause) => {
                throw Error(
                  `${name} waited for ${label}; rounds ${JSON.stringify(rounds().map((round) => [round.place, round.attempt.phase.kind]))}; daemon stderr: ${daemon?.stderrTail().trim() || "(empty)"}`,
                  { cause },
                );
              });
          await settled((rows) => rows.length > 0, "the first thread page");
          return {
            rounds,
            round(id: string) {
              const round = rounds().find((row) => row.id === id);
              if (!round) throw Error(`${name} has not installed round ${id}`);
              return round;
            },
            /** The installed phase of a round, or null while this device has not installed it. */
            phase: (id: string) => rounds().find((row) => row.id === id)?.attempt.phase ?? null,
            until: settled,
            /** The position of the newest thread state this device has sealed and installed. */
            head: () => socket.heads.at(-1)?.through ?? null,
            items: () =>
              Object.values(cache.read().rows).flatMap((entry) =>
                entry.row?.objectType === "timelineItem" ? [entry.row.value] : [],
              ),
          };
        },
      };
    }
    let a = await connect(paired.owner, "A"),
      b = await connect(viewer, "B");
    accepted(
      await a.rpc("executor.configure", {
        expectedVersion: null,
        registration: {
          family: "codex",
          instanceId: taskInstance,
          displayName: "Task peer fixture",
          enabled: true,
          credential: null,
          model: taskModel,
          permission: { selected: "ask", ceiling: "edits" },
          driver: {
            executable: process.execPath,
            configurationRoot: null,
            historyRoot: null,
            endpoint: null,
            variables: { [taskPeerVariable]: { kind: "literal", value: peer.origin } },
          },
        },
      }),
      "executorConfigured",
    );
    const refreshed = accepted(
      await a.rpc("executor.refresh", { projectId: project.id, instanceId: taskInstance }),
      "executorRefreshed",
    );
    if (!refreshed.snapshot) throw Error(`Task peer probe failed: ${JSON.stringify(refreshed)}`);
    return {
      peer,
      project,
      get a() {
        return a;
      },
      get b() {
        return b;
      },
      get daemon() {
        return current();
      },
      get now() {
        return clock;
      },
      /** The saved choices every case gives its tasks. */
      selection: { instanceId: taskInstance, model: taskModel, mode: "ask" as const },
      /** Starts a thread as the owner. Its first round reaches the peer and waits there. */
      async startThread(text = taskPrompt) {
        return accepted(
          await a.rpc("thread.start", {
            projectId: project.id,
            worktreeId: null,
            instanceId: taskInstance,
            model: taskModel,
            content: { text, references: [], attachments: [] },
          }),
          "threadStarted",
        );
      },
      async send(threadId: ThreadId, text: string) {
        return accepted(
          await a.rpc("input.send", {
            threadId,
            content: { text, references: [], attachments: [] },
          }),
          "inputScheduled",
        );
      },
      /**
       * Moves the daemon's wall and monotonic clocks to this instant and returns the pass that
       * ran there. The wait for that pass is armed before the clock moves.
       */
      async advanceTo(utcMs: number) {
        const { instanceId } = current().instance;
        const finished = scans
          .until((row) => row.bootId === instanceId && row.utcMs === utcMs, 0, waitMs)
          .catch((cause) => {
            throw Error(
              `No pass finished at ${utcMs} in boot ${instanceId}; saw ${JSON.stringify(scans.items.slice(-3))}; daemon stderr: ${daemon?.stderrTail().trim() || "(empty)"}`,
              { cause },
            );
          });
        clock = utcMs;
        await control({ kind: "advanceTo", utcMs }, "clock advance to " + utcMs);
        return finished;
      },
      /** Moves the clock without waiting for a pass, for a slot the writer will stop in. */
      async move(utcMs: number) {
        clock = utcMs;
        await control({ kind: "advanceTo", utcMs }, "clock move to " + utcMs);
      },
      /** Sets the instant the next boot starts at, as if the host kept time while stopped. */
      setClock(utcMs: number) {
        clock = utcMs;
      },
      arm: (stop: "beforeCommit" | "afterCommit", taskId: string, dueAt: number) =>
        control({ kind: "arm", boundary: stop, taskId, dueAt }, "arming " + stop),
      /** Lets a boot started with held dispatch claim its accepted inputs. */
      releaseDispatch: () => control({ kind: "releaseDispatch" }, "releasing dispatch"),
      /** Resolves with the boundary record once the writer has stopped there. */
      async stoppedAt(stop: "beforeCommit" | "afterCommit") {
        const marker = boundaryFile(host, stop);
        await waitFile(marker, waitMs);
        return v.parse(boundary, JSON.parse(readFileSync(marker, "utf8")));
      },
      async snapshot(taskId: string) {
        return v.parse(
          snapshot,
          (await control({ kind: "snapshot", taskId }, "snapshot")).snapshot,
        );
      },
      history: (threadId: ThreadId) => current().client.readInputHistory(threadId),
      /** The first receipt saved for a command of the owner, read from the database file. */
      receipt(command: string) {
        const db = openReceiptReader(host);
        try {
          return readReceipt(db, paired.owner.principal.id, v.parse(CommandIdSchema, command));
        } finally {
          db.close(true);
        }
      },
      owner: paired.owner.principal.id,
      /** Kills only the daemon and waits for its exit. Clients of the old boot are closed first. */
      async kill() {
        await Promise.all([...replicas].map((replica) => replica.close()));
        replicas.clear();
        const old = current();
        old.client.close();
        await old.kill();
        await old.close();
        daemon = undefined;
      },
      async stop() {
        await Promise.all([...replicas].map((replica) => replica.close()));
        replicas.clear();
        await current().close();
        daemon = undefined;
      },
      /** Boots on the same state and reconnects both devices with fresh snapshots. */
      async boot(options: { holdDispatch?: boolean } = {}) {
        const started = await boot(options.holdDispatch);
        a = await connect(paired.owner, "A");
        b = await connect(viewer, "B");
        return started;
      },
      close,
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
export type ScheduledTaskFixture = Awaited<ReturnType<typeof setup>>;
/** A real writer with an injected clock, the test's own peer and two separately authorized devices. */
export function withScheduledTasks(
  run: (f: ScheduledTaskFixture) => Promise<void>,
  options: { startAt?: number; zone?: string } = {},
) {
  return withState(async (dir) => {
    const f = await setup(
      dir,
      options.startAt ?? Date.UTC(2026, 0, 5, 14, 0),
      options.zone ?? "UTC",
    );
    try {
      await run(f);
    } finally {
      await f.close();
    }
  });
}
export type { RequestResult, CommandReceipt };
