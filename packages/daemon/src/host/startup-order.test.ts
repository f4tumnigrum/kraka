import { expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { openReceiptReader, openStore, openWriter } from "@kraka/environment";
import { HostInstanceIdSchema, StopResultSchema } from "@kraka/protocol";
import { localOwnerState } from "../../testing/local-writer";
import { startForeground as startService } from "./foreground";
import { startWriter } from "./writer-host";

// What the two hosts do while they start: the order of their steps, what a second start on a held
// directory gets, and what a start that fails halfway leaves behind. Recorded before the two
// starts share their first steps.

const limit = 60_000;
const entry = join(import.meta.dir, "../index.ts");
const posix = process.platform !== "win32";
const stateFiles = (directory: string) => readdirSync(directory).sort();
const privateDirectory = () => realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-startup-")));
const remove = (directory: string) => rmSync(directory, { recursive: true, force: true });

/** The names of the steps and of the details in the timing line a start prints, in order. */
function timingNames(printed: string) {
  const line = printed.split("\n").find((text) => text.startsWith("Writer startup timing "));
  if (!line) throw Error(`No startup timing in: ${printed}`);
  const timing: { steps: [string, number][]; details: [string, number][] } = JSON.parse(
    line.slice("Writer startup timing ".length),
  );
  return {
    steps: timing.steps.map(([name]) => name),
    details: timing.details.map(([name]) => name),
  };
}
/** Starts a durable writer for a local owner and gives what it printed to the error stream. */
async function startDurable(directory: string) {
  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    const writer = await startWriter(directory, null).then(
      (started) => started,
      (error: Error) => error,
    );
    return { writer, printed: errors.mock.calls.map((call) => String(call[0])).join("\n") };
  } finally {
    errors.mockRestore();
  }
}
/** A foreground host started the way the desktop starts it. */
function startForeground(directory: string) {
  const child = Bun.spawn([process.execPath, entry, "desktop-start", "--state-dir", directory], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const errors = new Response(child.stderr).text();
  const decoder = new TextDecoder();
  let printed = "";
  const drained = (async () => {
    for await (const chunk of child.stdout) printed += decoder.decode(chunk, { stream: true });
  })();
  const expired = setTimeout(() => child.kill(), limit - 10_000);
  return {
    errors,
    /** Resolves once the host printed a record of this kind. Throws if it ends without one. */
    async printed(kind: string) {
      const record = `"kind":"${kind}"`;
      while (!printed.includes(record)) {
        if (child.exitCode !== null) {
          await drained;
          if (printed.includes(record)) break;
          throw Error(`The foreground host ended without ${kind}: ${await errors}`);
        }
        await Bun.sleep(20);
      }
      return printed;
    },
    /** Stops the host with the line the desktop sends, and gives its exit code. */
    async stop() {
      child.stdin.write("stop-owned\n");
      await child.stdin.end();
      return child.exited;
    },
    exited: child.exited,
    async end() {
      clearTimeout(expired);
      child.kill();
      await child.exited;
    },
  };
}
/** Takes the writer lock of a directory nothing holds, and lets it go. Says what it got. */
async function lockIsFree(directory: string) {
  const lock = await openWriter(
    directory,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 1000,
  );
  if (lock.kind === "writer") lock.close();
  return lock.kind;
}

const storeDetails = [
  "db.open",
  "db.inspect",
  "db.wal",
  "db.synchronous",
  "db.begin",
  "db.base",
  "db.header",
  "db.deliveries",
  "db.indexes",
  "db.queuesSchema",
  "db.version",
  "db.worktrees",
  "db.settings",
  "db.sessions",
  "db.diff",
  "db.journal",
  "db.activities",
  "db.list",
  "db.journalSeed",
  "db.todos",
  "db.captures",
  "db.executors",
  "db.queueRecovery",
  "db.commit",
];
const accessDetails = [
  "access.directory",
  "access.files",
  "access.open",
  "access.pragma",
  "access.identityTable",
  "access.identity",
  "access.tables",
  "access.commit",
  "access.key",
];
const steps = [
  "writerLock",
  "databaseAndQueues",
  "owner",
  "access",
  "listener",
  "registerRecovery",
  "publish",
];

test(
  "a durable writer starts in this order",
  async () => {
    const { directory } = localOwnerState();
    const { writer, printed } = await startDurable(directory);
    try {
      if (writer instanceof Error) throw writer;
      expect(writer.kind).toBe("ready");
      expect(timingNames(printed)).toEqual({
        steps,
        details: [
          ...storeDetails,
          "owner.openedHook",
          "owner.executors",
          "owner.stops",
          "owner.read",
          "owner.key",
          ...accessDetails,
        ],
      });
    } finally {
      if (!(writer instanceof Error) && writer.kind === "ready") await writer.close();
      remove(directory);
    }
  },
  limit,
);

test(
  "a foreground host starts in this order",
  async () => {
    const directory = privateDirectory();
    const host = startForeground(directory);
    try {
      await host.printed("ready");
      expect(await host.stop()).toBe(0);
      expect(timingNames(await host.errors)).toEqual({
        steps,
        details: [
          ...storeDetails,
          "owner.openedHook",
          "owner.executors",
          "owner.stops",
          ...accessDetails,
        ],
      });
    } finally {
      await host.end();
      remove(directory);
    }
  },
  limit,
);

test(
  "a second durable writer on a held directory is told of the first and changes no file",
  async () => {
    const { directory } = localOwnerState();
    const first = await startWriter(directory, null);
    try {
      if (first.kind !== "ready") throw Error(first.kind);
      const before = stateFiles(directory);
      const second = await startWriter(directory, null);
      expect(second.kind).toBe("existingInstance");
      if (second.kind === "existingInstance") expect(second.instance).toEqual(first.instance);
      expect(stateFiles(directory)).toEqual(before);
    } finally {
      if (first.kind === "ready") await first.close();
      remove(directory);
    }
  },
  limit,
);

test(
  "a second foreground host on a held directory prints the first and exits cleanly",
  async () => {
    const directory = privateDirectory();
    const first = startForeground(directory);
    let second: ReturnType<typeof startForeground> | undefined;
    try {
      const ready = JSON.parse(
        (await first.printed("ready")).split("\n").find((line) => line.includes('"ready"')) ?? "",
      );
      second = startForeground(directory);
      const printed = (await second.printed("existingInstance")).trim();
      expect(JSON.parse(printed)).toEqual({
        kind: "existingInstance",
        publication: ready.publication,
      });
      expect(await second.exited).toBe(0);
      expect(await first.stop()).toBe(0);
    } finally {
      await second?.end();
      await first.end();
      remove(directory);
    }
  },
  limit,
);

// A directory where the access store keeps its write-ahead log. The access host refuses to open
// beside it, and nothing before the access host looks at it.
const unopenable = "access.sqlite-wal";

test(
  "a durable writer whose access store cannot open fails, lets the lock go and publishes nothing",
  async () => {
    const { directory } = localOwnerState();
    try {
      mkdirSync(join(directory, unopenable));
      const { writer } = await startDurable(directory);
      expect(writer instanceof Error ? writer.message : writer.kind).toBe("Invalid state file");
      expect(existsSync(join(directory, "instance.json"))).toBe(false);
      expect(await lockIsFree(directory)).toBe("writer");
    } finally {
      remove(directory);
    }
  },
  limit,
);

test(
  "a foreground host whose access store cannot open fails, lets the lock go and publishes nothing",
  async () => {
    const directory = privateDirectory();
    mkdirSync(join(directory, unopenable));
    const host = startForeground(directory);
    try {
      expect(await host.exited).not.toBe(0);
      expect(await host.errors).toContain("Invalid state file");
      expect(existsSync(join(directory, "instance.json"))).toBe(false);
      expect(await lockIsFree(directory)).toBe("writer");
    } finally {
      await host.end();
      remove(directory);
    }
  },
  limit,
);

// A service checks its upgrade state with the lock held and the store not yet open. The check is
// the only step of a service start that runs here without an installed service.
test(
  "a service start that fails its upgrade check lets the lock go and makes no store",
  async () => {
    const directory = privateDirectory();
    try {
      const failure = await startService(directory, "service").then(
        () => null,
        (error: Error) => error.message,
      );
      expect(failure).toBe("Installed service is missing its installation root");
      expect(existsSync(join(directory, "environment.sqlite"))).toBe(false);
      expect(existsSync(join(directory, "instance.json"))).toBe(false);
      expect(await lockIsFree(directory)).toBe("writer");
    } finally {
      remove(directory);
    }
  },
  limit,
);

const ownership = "State directory must belong to this OS user and have mode 0700";

test.skipIf(!posix)(
  "a durable writer on a directory others may enter fails before it makes any file",
  async () => {
    const { directory } = localOwnerState();
    try {
      chmodSync(directory, 0o750);
      const { writer } = await startDurable(directory);
      expect(writer instanceof Error ? writer.message : writer.kind).toBe(ownership);
      expect(stateFiles(directory)).toEqual(["local-owner.json"]);
    } finally {
      remove(directory);
    }
  },
  limit,
);

test.skipIf(!posix)(
  "a foreground host on a directory others may enter fails before it makes any file",
  async () => {
    const directory = privateDirectory();
    chmodSync(directory, 0o750);
    const host = startForeground(directory);
    try {
      expect(await host.exited).not.toBe(0);
      expect(await host.errors).toContain(ownership);
      expect(stateFiles(directory)).toEqual([]);
    } finally {
      await host.end();
      remove(directory);
    }
  },
  limit,
);

/**
 * Leaves in the directory's store one stop that was sent to its executor an hour ago and has had
 * no answer: the state a writer finds when the one before it went down while a stop was waiting.
 * The stop names a round the store does not hold, so nothing but its own deadline can settle it.
 */
async function leaveWaitingStop(directory: string) {
  const lock = await openWriter(
    directory,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const sent = Date.now() - 3_600_000;
  const stop = v.parse(StopResultSchema, {
    kind: "stopResult",
    stopCommandId: crypto.randomUUID(),
    threadId: crypto.randomUUID(),
    roundId: crypto.randomUUID(),
    attemptId: crypto.randomUUID(),
    instanceId: "instance",
    epoch: 1,
    sessionId: "session",
    rootId: "root",
    requestedAt: sent,
    dispatchedAt: sent,
    reachedAt: null,
    timedOutAt: null,
    disposition: "pending",
  });
  store.db.run("INSERT INTO round_stops VALUES(?,?,?)", [
    stop.threadId,
    stop.stopCommandId,
    JSON.stringify(stop),
  ]);
  store.db.close(true);
  lock.close();
  return stop;
}
function readStop(directory: string, stop: v.InferOutput<typeof StopResultSchema>) {
  const db = openReceiptReader(directory);
  try {
    const row = db
      .query<{ data: string }, [string, string]>(
        "SELECT data FROM round_stops WHERE thread=? AND command=?",
      )
      .get(stop.threadId, stop.stopCommandId);
    return row ? v.parse(StopResultSchema, JSON.parse(row.data)) : null;
  } finally {
    db.close(true);
  }
}

test(
  "a durable writer that finds a stop waiting past its deadline records it as unconfirmed",
  async () => {
    const { directory } = localOwnerState();
    try {
      const stop = await leaveWaitingStop(directory);
      const started = Date.now();
      const writer = await startWriter(directory, null);
      if (writer.kind !== "ready") throw Error(writer.kind);
      try {
        // The deadline is a timer of the writer, so the record follows the start by a turn.
        while (readStop(directory, stop)?.disposition === "pending") await Bun.sleep(10);
      } finally {
        await writer.close();
      }
      const settled = readStop(directory, stop);
      expect(settled).toEqual({
        ...stop,
        disposition: "unconfirmed",
        timedOutAt: expect.any(Number),
      });
      expect(settled?.timedOutAt).toBeGreaterThanOrEqual(started);
    } finally {
      remove(directory);
    }
  },
  limit,
);

test(
  "a foreground host that finds a stop waiting past its deadline records it as unconfirmed",
  async () => {
    const directory = privateDirectory();
    const stop = await leaveWaitingStop(directory);
    const started = Date.now();
    const host = startForeground(directory);
    try {
      await host.printed("ready");
      while (readStop(directory, stop)?.disposition === "pending") await Bun.sleep(10);
      expect(await host.stop()).toBe(0);
      const settled = readStop(directory, stop);
      expect(settled).toEqual({
        ...stop,
        disposition: "unconfirmed",
        timedOutAt: expect.any(Number),
      });
      expect(settled?.timedOutAt).toBeGreaterThanOrEqual(started);
    } finally {
      await host.end();
      remove(directory);
    }
  },
  limit,
);
