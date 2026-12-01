import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readRound } from "../store/store";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  CaptureIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  RoundPhaseSchema,
} from "@kraka/protocol";
import {
  recoverInputDelivery,
  transitionRound,
  type DeliveryRecovery,
  type RoundReport,
} from "./round";
import {
  ticket,
  secondTicket,
  proof,
  root,
  captureId,
  messageId,
  threadId,
  phases,
  reports,
  accepted,
  roundDestinations,
} from "../../testing/round-fixtures";

for (const phase of Object.values(phases)) {
  test(`round reports accepted from ${phase.kind}`, () => {
    for (const event of Object.values(reports)) {
      const result = transitionRound({ ...ticket, phase }, event);
      expect(result.kind === "ok" ? result.value.kind : "rejected", event.kind).toBe(
        roundDestinations[phase.kind][event.kind] ?? "rejected",
      );
    }
  }, 30000);
}
test("a child ending or a stale attempt cannot close the root", () => {
  const working = { ...ticket, phase: phases.working };
  expect(
    transitionRound(working, {
      ...reports.rootEnded,
      root: { ...root, id: v.parse(NativeRootTurnIdSchema, "child") },
    }),
  ).toEqual({ kind: "rejected", reason: "wrongNativeRoot" });
  expect(
    transitionRound(working, { ...reports.rootEnded, attemptId: secondTicket.attemptId }),
  ).toEqual({ kind: "rejected", reason: "wrongAttempt" });
  expect(
    transitionRound(working, { ...reports.rootEnded, deliveryId: secondTicket.deliveryId }),
  ).toEqual({ kind: "rejected", reason: "wrongDelivery" });
  expect(transitionRound(working, { ...reports.rootEnded, endedAt: 0 })).toEqual({
    kind: "rejected",
    reason: "invalidState",
  });
  expect(
    transitionRound(
      { ...ticket, phase: phases.closing },
      {
        ...reports.captureSettled,
        capture: { ...reports.captureSettled.capture, id: v.parse(CaptureIdSchema, "other") },
      },
    ),
  ).toEqual({ kind: "rejected", reason: "wrongCapture" });
}, 30000);
test("a receipt cannot be joined to a root in a different native session", () => {
  const otherSessionRoot = {
    ...root,
    sessionId: v.parse(NativeSessionIdSchema, "other-session"),
  };
  expect(
    transitionRound(
      { ...ticket, phase: phases.received },
      {
        ...reports.rootStarted,
        root: otherSessionRoot,
      },
    ),
  ).toEqual({ kind: "rejected", reason: "wrongNativeRoot" });
  const lost = accepted(
    transitionRound({ ...ticket, phase: phases.received }, reports.observationLost),
  );
  expect(
    transitionRound({ ...ticket, phase: lost }, { ...reports.rootStarted, root: otherSessionRoot }),
  ).toEqual({ kind: "rejected", reason: "wrongNativeRoot" });
}, 30000);
test("replayed native evidence keeps the first timestamps and matching capture", () => {
  const attempt = { ...ticket, phase: phases.working };
  const replayRoot = { ...root, beganAt: 15 };
  expect(accepted(transitionRound(attempt, { ...reports.rootStarted, root: replayRoot }))).toEqual(
    phases.working,
  );
  const closing = accepted(transitionRound(attempt, { ...reports.rootEnded, root: replayRoot }));
  expect(closing).toEqual(phases.closing);
  expect(
    accepted(transitionRound({ ...ticket, phase: closing }, { ...reports.rootEnded, endedAt: 30 })),
  ).toEqual(closing);
  for (const outcome of ["failed", "stopped", "lost"] as const) {
    const end = { ...ticket, kind: "rootEnded", root, outcome, endedAt: 20 } satisfies RoundReport;
    const early = accepted(transitionRound(attempt, end));
    expect(early).toEqual({ ...phases.endedEarly, reason: outcome });
    expect(accepted(transitionRound({ ...ticket, phase: early }, end))).toEqual(early);
  }
}, 30000);
test("inspection can close a previously received input even when observation was lost before root start", () => {
  const lost = accepted(
    transitionRound({ ...ticket, phase: phases.received }, reports.observationLost),
  );
  expect(accepted(transitionRound({ ...ticket, phase: lost }, reports.rootEnded))).toEqual(
    phases.closing,
  );
  expect(
    transitionRound(
      { ...ticket, phase: lost },
      {
        ...reports.rootStarted,
        root: { ...root, sessionId: v.parse(NativeSessionIdSchema, "other") },
      },
    ).kind,
  ).toBe("rejected");
}, 30000);

const recoveries: DeliveryRecovery[] = ["none", "query", "deduplicate"];
test("restart distinguishes held human input, query-only recovery, and safe ticket reuse in every phase", () => {
  for (const phase of Object.values(phases))
    for (const source of ["person", "automation"] as const)
      for (const recovery of recoveries) {
        const next = recoverInputDelivery(phase, source, recovery);
        const gate = source === "person" ? "held" : "eligible";
        switch (phase.kind) {
          case "filed":
            expect(next).toEqual(
              source === "automation" && recovery === "none"
                ? phases.uncertain
                : { kind: "filed", gate },
            );
            break;
          case "armed":
          case "handed":
          case "recovering":
            expect(next).toEqual(
              recovery === "none"
                ? phases.uncertain
                : {
                    kind: "recovering",
                    prior: phase.kind === "recovering" ? phase.prior : phase,
                    gate,
                    action: recovery === "query" ? "inspectInput" : "retrySameDelivery",
                  },
            );
            break;
          case "received":
            expect(next).toEqual({
              kind: "unobserved",
              next: "inspectRoot",
              seen: { kind: "input", proof },
            });
            break;
          case "working":
            expect(next).toEqual(phases.unobserved);
            break;
          default:
            expect(next).toEqual(phase);
        }
      }
}, 30000);

test("a correlated terminal reply preserves an unobserved start and the native end reason", () => {
  const end = { ...reports.rootEnded, root: { ...root, beganAt: null } };
  for (const outcome of ["superseded", "unknown"] as const) {
    const report = { ...end, outcome, nativeReason: "peer replaced task" };
    const phase = accepted(transitionRound({ ...ticket, phase: phases.handed }, report));
    expect(phase).toEqual({
      kind: "endedEarly",
      root: end.root,
      receipt: null,
      endedAt: end.endedAt,
      nativeReason: report.nativeReason,
      reason: outcome,
    });
    expect(accepted(transitionRound({ ...ticket, phase }, report))).toEqual(phase);
  }
}, 30000);

test("round completion persists observed and executor times independently through replay and capture", () => {
  const evidence = {
    source: "environmentObserved",
    executorEndedAt: null,
    environmentObservedAt: 20,
  } as const;
  const report = { ...reports.rootEnded, endTimeEvidence: evidence };
  const closing = accepted(transitionRound({ ...ticket, phase: phases.handed }, report));
  expect(closing).toMatchObject({ endedAt: 20, endTimeEvidence: evidence });
  const persisted = v.parse(RoundPhaseSchema, JSON.parse(JSON.stringify(closing)));
  const finished = accepted(
    transitionRound({ ...ticket, phase: persisted }, reports.captureSettled),
  );
  expect(finished).toMatchObject({ kind: "finished", endTimeEvidence: evidence });
  expect(
    accepted(
      transitionRound(
        { ...ticket, phase: finished },
        {
          ...report,
          endedAt: 30,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: 30,
            environmentObservedAt: 31,
          },
        },
      ),
    ),
  ).toEqual(finished);
  expect(transitionRound({ ...ticket, phase: phases.handed }, { ...report, endedAt: 21 })).toEqual({
    kind: "rejected",
    reason: "invalidState",
  });
}, 30000);

test("executor time remains independent of observation time on early termination", () => {
  const evidence = {
    source: "executorReported",
    executorEndedAt: 20,
    environmentObservedAt: 35,
  } as const;
  const report = { ...reports.rootEnded, outcome: "stopped", endTimeEvidence: evidence } as const;
  const early = accepted(transitionRound({ ...ticket, phase: phases.working }, report));
  expect(v.parse(RoundPhaseSchema, JSON.parse(JSON.stringify(early)))).toMatchObject({
    kind: "endedEarly",
    endedAt: 20,
    endTimeEvidence: evidence,
  });
  expect(transitionRound({ ...ticket, phase: phases.working }, { ...report, endedAt: 35 })).toEqual(
    { kind: "rejected", reason: "invalidState" },
  );
  expect(v.parse(RoundPhaseSchema, phases.finished)).not.toHaveProperty("endTimeEvidence");
}, 30000);

test("settling a reopened closing round preserves the first native end and its two clocks", () => {
  for (const source of ["executorReported", "environmentObserved", "unknown"] as const) {
    const dir = mkdtempSync(join(tmpdir(), "kraka-round-time-")),
      path = join(dir, "round.sqlite");
    let db = new Database(path, { create: true });
    try {
      const endedAt = source === "environmentObserved" ? 45 : 20;
      const report = {
        ...reports.rootEnded,
        endedAt,
        ...(source === "unknown"
          ? {}
          : { endTimeEvidence: { source, executorEndedAt: 20, environmentObservedAt: 45 } }),
      };
      const closing = accepted(transitionRound({ ...ticket, phase: phases.working }, report));
      db.run("CREATE TABLE rounds(id TEXT PRIMARY KEY,data TEXT)");
      const round = {
        id: "round",
        threadId,
        messageId,
        place: "1",
        version: "2",
        attempt: { ...ticket, phase: closing },
      };
      db.run("INSERT INTO rounds VALUES(?,?)", [round.id, JSON.stringify(round)]);
      db.close(true);
      db = new Database(path);
      const restored = readRound(db, round.id);
      if (!restored) throw Error("Missing closing round");
      const duplicate = accepted(
        transitionRound(restored.attempt, {
          ...report,
          endedAt: 70,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: 70,
            environmentObservedAt: 85,
          },
        }),
      );
      const outcome = accepted(
        transitionRound({ ...ticket, phase: duplicate }, reports.captureSettled),
      );
      expect(outcome).toMatchObject({
        kind: "finished",
        captureId,
        endedAt,
        endTimeEvidence: {
          source,
          executorEndedAt: source === "unknown" ? null : 20,
          environmentObservedAt: source === "unknown" ? null : 45,
        },
      });
    } finally {
      db.close(true);
      rmSync(dir, { recursive: true, force: true });
    }
  }
}, 30000);
