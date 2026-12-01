import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import type { ThreadId } from "@kraka/protocol";
import { importHarness } from "../session/native-import-daemon";
import { piControl, seedPiBranches } from "../../../packages/adapter-pi/testing/pi-rpc";
import { removeFixtureState } from "../shared/replay-process";

const ledgerRow = v.looseObject({
  event: v.string(),
  pid: v.number(),
  epoch: v.number(),
  frame: v.optional(v.looseObject({ type: v.string() })),
  args: v.optional(v.array(v.string())),
});
const entryRow = v.looseObject({
  type: v.string(),
  id: v.optional(v.string()),
  parentId: v.optional(v.nullable(v.string())),
});
export const piModels = {
  chat: { id: "sample-provider/sample-chat", options: {} },
  reasoner: "other-provider/sample-reasoner",
};

/**
 * The production daemon with the Pi family, two signed clients and the compiled peer. Two
 * instances keep separate account and session roots. The first holds a branched session file.
 */
export async function openPiSessions(peer: string, hold: readonly string[] = []) {
  const dir = realpathSync.native(await mkdtemp(join(tmpdir(), "kraka-s46-")));
  const make = (name: string) => {
    const path = join(dir, name);
    mkdirSync(path);
    return realpathSync.native(path);
  };
  const project = make("project");
  const control = piControl(hold);
  const ledger = join(dir, "pi-ledger.jsonl");
  const literal = (value: string) => ({ kind: "literal" as const, value });
  const roots = (name: string) => ({
    account: make(`${name}-account`),
    sessions: make(`${name}-sessions`),
  });
  const first = roots("first"),
    second = roots("second");
  const source = seedPiBranches(first.sessions, project);
  const instances = { first: "pi-first", second: "pi-second" } as const;
  const registration = (instanceId: string, at: ReturnType<typeof roots>) => ({
    version: "1",
    enabled: true,
    credential: null,
    family: "pi",
    instanceId,
    displayName: `Pi ${instanceId}`,
    driver: {
      executable: peer,
      endpoint: null,
      configurationRoot: at.account,
      historyRoot: at.sessions,
      variables: {
        KRAKA_PI_LEDGER: literal(ledger),
        KRAKA_PI_CONTROL: literal(control.url),
        KRAKA_PI_SECOND_MODEL: literal("1"),
      },
    },
    model: piModels.chat,
    permission: { selected: "ask", ceiling: "edits" },
  });
  let harness: Awaited<ReturnType<typeof importHarness>>;
  try {
    harness = await importHarness(dir, project, undefined, () => [
      registration(instances.first, first),
      registration(instances.second, second),
    ]);
  } catch (error) {
    await control.close();
    await removeFixtureState(dir);
    throw error;
  }
  const rows = () =>
    existsSync(ledger)
      ? readFileSync(ledger, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => v.parse(ledgerRow, JSON.parse(line)))
      : [];
  let closing: Promise<ReturnType<typeof rows>> | null = null;
  return {
    ...harness,
    get store() {
      return harness.store;
    },
    get projectId() {
      return harness.projectId;
    },
    project,
    source,
    roots: { first, second },
    instances,
    signals: control.signals,
    release: control.release,
    /** The next occurrence of a peer step at or after a position in the signal journal. */
    step: (event: string, since = 0) =>
      control.signals
        .until((row) => row.event === event, since, 20_000)
        .catch((cause) => {
          const tail = control.signals.items.slice(-6).map((row) => row.event);
          throw Error(`Waiting for Pi step ${event}; last steps ${JSON.stringify(tail)}`, {
            cause,
          });
        }),
    rows,
    /** Commands of one type that reached any Pi process, in the order they were read. */
    frames: (type: string) =>
      rows().flatMap((row) =>
        row.event === "frameRead" && row.frame?.type === type ? [row.frame] : [],
      ),
    /** The entries of a session file in append order. */
    entries: (file: string) =>
      readFileSync(file, "utf8")
        .split("\n")
        .slice(1)
        .filter(Boolean)
        .map((line) => v.parse(entryRow, JSON.parse(line))),
    sessionFile: (sessions: string, id: string) => join(sessions, `fixture_${id}.jsonl`),
    /** Subscribes one signed client to a thread and reads what its cache holds. */
    async watch(threadId: ThreadId, client: 0 | 1 = 0) {
      const replica = harness.replica(client);
      const opened = await replica.client.open(threadId, null, true);
      if ((await opened.receipt).kind !== "accepted") throw Error("Thread subscription failed");
      const cached = () =>
        Object.values(replica.cache.read().rows).flatMap((r) => (r.row ? [r.row] : []));
      return {
        replica,
        rows: cached,
        rounds: () => cached().flatMap((r) => (r.objectType === "round" ? [r.value] : [])),
        todos: () => cached().flatMap((r) => (r.objectType === "todoRequest" ? [r.value] : [])),
        operation: (deliveryId: string) =>
          replica.cache.read().contextOperations?.[JSON.stringify([threadId, deliveryId])],
        rollback: (commandId: string) =>
          Object.values(replica.cache.read().scopes)
            .map((scope) => scope.rollbacks?.[commandId])
            .find((progress) => progress !== undefined),
        until: (predicate: () => boolean, label: string, ms = 30_000) =>
          replica.until(predicate, label, ms),
      };
    },
    /** Releases held frames, closes clients and the daemon, then returns the drained native ledger. */
    close() {
      closing ??= (async () => {
        const failures: unknown[] = [];
        const attempt = async (step: () => Promise<unknown> | unknown) => {
          try {
            await step();
          } catch (error) {
            failures.push(error);
          }
        };
        control.drain();
        // The writer waits for every Pi child it started.
        await attempt(harness.close);
        const final = rows();
        await attempt(control.close);
        await attempt(() => removeFixtureState(dir));
        if (failures.length) throw new AggregateError(failures, "Pi session fixture shutdown");
        return final;
      })();
      return closing;
    },
  };
}
export type PiSessions = Awaited<ReturnType<typeof openPiSessions>>;
