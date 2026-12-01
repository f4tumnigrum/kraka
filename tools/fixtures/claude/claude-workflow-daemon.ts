import { mkdirSync, realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  ExecutorInstanceIdSchema,
  type AttemptId,
  type ContextOperation,
  type RollbackProgress,
  type Round,
  type Thread,
  type ThreadId,
  type WorkflowActivityResult,
} from "@kraka/protocol";
import { claudePeerControl } from "../shared/claude-peer-control";
import { importHarness } from "../session/native-import-daemon";
import { removeFixtureState, within } from "../shared/replay-process";

/** Compiles the CLI peer once for a run. The path is absolute and ends in .exe on Windows. */
export async function buildClaudePeer(root: string) {
  const executable = join(root, process.platform === "win32" ? "claude-peer.exe" : "claude-peer");
  const build = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "../../../packages/adapter-claude-code/testing/claude-cli-peer.ts"),
      "--outfile",
      executable,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);
  if (code !== 0) throw Error("Building the Claude peer failed: " + errors);
  return executable;
}

/** The production Claude family against the compiled peer, with a writer and two signed clients. */
export async function openClaudeWorkflow(peer: string, scenario: "workflow" | "history") {
  const dir = await mkdtemp(join(tmpdir(), "kraka-s44-"));
  const control = claudePeerControl();
  const instanceId = v.parse(ExecutorInstanceIdSchema, "claude-full");
  let harness: Awaited<ReturnType<typeof importHarness>>;
  try {
    // A plain directory keeps the in-process writer free of checkpoint workers.
    const project = join(dir, "project"),
      account = join(dir, "claude-account");
    mkdirSync(project);
    mkdirSync(account);
    const literal = (value: string) => ({ kind: "literal" as const, value });
    const registrations = () => [
      {
        version: "1",
        enabled: true,
        credential: null,
        family: "claude-code",
        instanceId,
        displayName: "Claude full adapter",
        driver: {
          executable: peer,
          endpoint: null,
          configurationRoot: realpathSync.native(account),
          historyRoot: null,
          variables: {
            KRAKA_CLAUDE_PEER: literal(control.url),
            KRAKA_CLAUDE_CASE: literal(scenario),
          },
        },
        model: { id: "claude-sonnet-4-6", options: {} },
        permission: { selected: "ask", ceiling: "ask" },
      },
    ];
    harness = await importHarness(dir, realpathSync.native(project), undefined, registrations);
  } catch (error) {
    await control.close().catch(() => {});
    await removeFixtureState(dir);
    throw error;
  }
  const f = harness;
  const rounds = (index: 0 | 1) =>
    Object.values(f.replica(index).cache.read().rows).flatMap((r): Round[] =>
      r.row?.objectType === "round" ? [r.row.value] : [],
    );
  const threads = (index: 0 | 1) =>
    Object.values(f.replica(index).cache.read().rows).flatMap((r): Thread[] =>
      r.row?.objectType === "thread" ? [r.row.value] : [],
    );
  let closing: Promise<void> | null = null;
  return {
    ...f,
    get store() {
      return f.store;
    },
    get projectId() {
      return f.projectId;
    },
    control,
    instanceId,
    rounds,
    threads,
    /** Opens the thread on one client, so every later change arrives as an installed pass. */
    async follow(index: 0 | 1, threadId: ThreadId) {
      await (await f.replica(index).client.open(threadId, null, true)).receipt;
    },
    /** Waits for an installed round in the given phase and returns it. */
    async round<K extends Round["attempt"]["phase"]["kind"]>(
      index: 0 | 1,
      roundId: Round["id"],
      kind: K,
    ) {
      const find = () =>
        rounds(index).find((r) => r.id === roundId && r.attempt.phase.kind === kind);
      await f.replica(index).until(() => !!find(), "round " + roundId + " " + kind, 30_000);
      const round = find();
      if (!round) throw Error("Missing round");
      const phase = round.attempt.phase;
      if (phase.kind !== kind) throw Error("Missing phase");
      return { round, phase: phase as Extract<Round["attempt"]["phase"], { kind: K }> };
    },
    /** Reads the committed activity, then waits revision by revision until it satisfies the caller. */
    async workflows(
      index: 0 | 1,
      threadId: ThreadId,
      attemptId: AttemptId,
      until: (activity: WorkflowActivityResult) => boolean,
    ) {
      let after: number | null = null;
      for (;;) {
        const activity: WorkflowActivityResult = await f.rpc(
          index,
          "thread.readWorkflows",
          { threadId, attemptId, afterRevision: after, waitMs: after === null ? 0 : 8000 },
          "workflowActivity",
        );
        if (until(activity)) return activity;
        if (activity.revision === after)
          throw Error("No committed workflow update after " + JSON.stringify(activity));
        after = activity.revision;
      }
    },
    /** Waits for an installed context operation of one delivery that satisfies the caller. */
    async operation(
      index: 0 | 1,
      deliveryId: string,
      until: (operation: ContextOperation) => boolean,
      label: string,
    ) {
      const find = () =>
        Object.values(f.replica(index).cache.read().contextOperations ?? {}).find(
          (op) => op.deliveryId === deliveryId && until(op),
        );
      await f.replica(index).until(() => !!find(), label, 30_000);
      const operation = find();
      if (!operation) throw Error("Missing context operation");
      return operation;
    },
    async rollback(index: 0 | 1, id: string, until: (progress: RollbackProgress) => boolean) {
      const find = () =>
        Object.values(f.replica(index).cache.read().scopes)
          .flatMap((scope) => Object.values(scope.rollbacks ?? {}))
          .find((progress) => progress.commandId === id && until(progress));
      await f.replica(index).until(() => !!find(), "rollback " + id, 30_000);
      const progress = find();
      if (!progress) throw Error("Missing rollback");
      return progress;
    },
    /** Clients, then the writer and its executor children, then each peer's EOF, then the directory. */
    close() {
      closing ??= (async () => {
        const failures: unknown[] = [];
        for (const step of [
          f.close,
          () => within(control.close(), 20_000, "Claude peer EOF"),
          () => removeFixtureState(dir),
        ])
          try {
            await step();
          } catch (error) {
            failures.push(error);
          }
        if (failures.length) throw new AggregateError(failures, "Claude workflow shutdown failed");
      })();
      return closing;
    },
  };
}
