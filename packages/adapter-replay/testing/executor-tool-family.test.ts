import { afterEach, expect, spyOn, test } from "bun:test";
import * as v from "valibot";
import type { AdapterEventPayload, ExecutorRegistration } from "@kraka/environment";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  ObjectVersionSchema,
} from "@kraka/protocol";
import { nativeEvent, toolFamily } from "./executor-tool-family";

const registration: ExecutorRegistration = {
  family: "replay",
  instanceId: v.parse(ExecutorInstanceIdSchema, "primary"),
  version: v.parse(ObjectVersionSchema, "1"),
  displayName: "Primary",
  enabled: true,
  driver: {
    executable: null,
    endpoint: null,
    configurationRoot: null,
    historyRoot: null,
    variables: {},
  },
  credential: null,
  model: null,
  permission: { ceiling: "ask", selected: "ask" },
};
const permit = { capabilityVersion: 1, support: { kind: "native" } } as const;

// The real clock can move on between any two readings. This one always does.
let clock: ReturnType<typeof spyOn<DateConstructor, "now">> | undefined;
function everyReadingLater() {
  let now = 1_800_000_000_000;
  clock = spyOn(Date, "now").mockImplementation(() => now++);
}
afterEach(() => {
  clock?.mockRestore();
  clock = undefined;
}, 30000);

async function openSession() {
  const family = await toolFamily(() => {});
  const probe = await family.probe(registration, "/", {});
  const attempt = v.parse(AttemptIdSchema, crypto.randomUUID());
  const opened = await probe.driver(0).open(null, attempt, {
    workingDirectory: "/",
    additionalDirectories: [],
    environment: {},
    model: { id: "model-a", options: {} },
    permission: registration.permission,
  });
  if (opened.kind !== "ok") throw Error("The tool family refused to open a session");
  const session = opened.value;
  const events = session.events()[Symbol.asyncIterator]();
  /** Reads events until the round's end and returns it. */
  async function roundEnd() {
    for (;;) {
      const next = await events.next();
      if (next.done) throw Error("The session ended without a round end");
      if (next.value.payload.kind === "roundEnded") return next.value.payload;
    }
  }
  return { attempt, session, roundEnd };
}
// The environment refuses the end of a round whose end time and observation time differ, and
// the dispatch that reported it fails without a word.
function oneInstant(end: Extract<AdapterEventPayload, { kind: "roundEnded" }>) {
  expect(end.endTimeEvidence).toEqual({
    source: "environmentObserved",
    executorEndedAt: null,
    environmentObservedAt: end.endedAt,
  });
}

test("a round the test finishes ends at one instant, though the clock moves at every reading", async () => {
  const { attempt, session, roundEnd } = await openSession();
  everyReadingLater();
  nativeEvent(attempt, "finish", "done");
  const end = await roundEnd();
  expect(end.outcome).toEqual({ reason: "completed", nativeReason: null });
  oneInstant(end);
  await session.close("finished");
}, 30000);
test("a round the environment stops ends at one instant, though the clock moves at every reading", async () => {
  const { attempt, session, roundEnd } = await openSession();
  everyReadingLater();
  const stopped = await session.invoke(permit, {
    kind: "stop",
    capability: "stopRound",
    deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
    attemptId: attempt,
  });
  expect(stopped.kind).toBe("ok");
  const end = await roundEnd();
  expect(end.outcome).toEqual({ reason: "stopped", nativeReason: "stopped" });
  oneInstant(end);
  await session.close("finished");
}, 30000);
