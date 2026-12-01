import { AsyncLocalStorage } from "node:async_hooks";

type StartupStep =
  | "writerLock"
  | "upgradePreflight"
  | "databaseAndQueues"
  | "owner"
  | "access"
  | "listener"
  | "registerRecovery"
  | "publish";
export type WriterStartupMark = (step: StartupStep) => void;
type StartupDetail =
  | "db.open"
  | "db.inspect"
  | "db.wal"
  | "db.synchronous"
  | "db.begin"
  | "db.base"
  | "db.header"
  | "db.deliveries"
  | "db.indexes"
  | "db.queuesSchema"
  | "db.version"
  | "db.worktrees"
  | "db.settings"
  | "db.sessions"
  | "db.diff"
  | "db.journal"
  | "db.activities"
  | "db.list"
  | "db.journalSeed"
  | "db.todos"
  | "db.captures"
  | "db.executors"
  | "db.queueRecovery"
  | "db.commit"
  | "owner.fixtureRegistry"
  | "owner.fixtureSecrets"
  | "owner.openedHook"
  | "owner.executors"
  | "owner.stops"
  | "owner.read"
  | "owner.key"
  | "access.directory"
  | "access.files"
  | "access.open"
  | "access.pragma"
  | "access.identityTable"
  | "access.identity"
  | "access.tables"
  | "access.commit"
  | "access.key"
  | "upgrade.pointer.read"
  | "upgrade.state.read"
  | "upgrade.release.hash"
  | "upgrade.database.header"
  | "upgrade.recovery";
type StartupTrace = {
  active: boolean;
  gitProcesses: number;
  lastDetail: number;
  details: [StartupDetail, number][];
};
const startup = new AsyncLocalStorage<StartupTrace>();
const roundedMs = (ms: number) => Math.round(ms * 100) / 100;
export function markStartupDetail(label: StartupDetail) {
  const trace = startup.getStore();
  if (!trace?.active) return;
  const now = performance.now();
  trace.details.push([label, roundedMs(now - trace.lastDetail)]);
  trace.lastDetail = now;
}

export function measureWriterStartup<T>(work: (mark: WriterStartupMark) => Promise<T>) {
  const start = performance.now(),
    trace: StartupTrace = { active: true, gitProcesses: 0, lastDetail: start, details: [] };
  const steps: [StartupStep, number][] = [];
  let previous = start;

  const mark = (step: StartupStep) => {
    const now = performance.now();
    steps.push([step, roundedMs(now - previous)]);
    previous = now;
    trace.lastDetail = now;
    if (step === "publish") {
      trace.active = false;
      console.error(
        "Writer startup timing " +
          JSON.stringify({
            totalMs: roundedMs(now - start),
            processAgeMs: roundedMs(now),
            gitProcesses: trace.gitProcesses,
            steps,
            details: trace.details,
          }),
      );
    }
  };
  return startup
    .run(trace, () => work(mark))
    .finally(() => {
      trace.active = false;
    });
}

/** Whether the caller runs inside a writer startup that has not published yet. */
export function writerStartupActive() {
  return startup.getStore()?.active === true;
}
/** Adds Git processes to the running startup's count. Does nothing after publish or outside a startup. */
export function countStartupGit(processes: number) {
  const trace = startup.getStore();
  if (trace?.active) trace.gitProcesses += processes;
}
