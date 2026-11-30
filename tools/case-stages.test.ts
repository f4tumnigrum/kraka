import { expect, test } from "bun:test";
import { boundedCase } from "./fixtures/case-stages";
import { Journal } from "./fixtures/route-network";
import { rejection, settled } from "./fixtures/settled";

const limits = { budgetMs: 2000, unwindMs: 2000 };
test("a case that finishes returns its value", async () => {
  const value = await boundedCase("sample case", limits, async (stage) => {
    stage("first step");
    stage("second step");
    return 7;
  });
  expect(value).toBe(7);
}, 30000);
test("a case that fails keeps its own error", async () => {
  const failure = Error("expected 1 to be 2");
  expect(
    await rejection(
      boundedCase("sample case", limits, async (stage) => {
        stage("compare");
        throw failure;
      }),
    ),
  ).toBe(failure);
}, 30000);
test("a case over budget is cancelled, unwinds and names the open step", async () => {
  let closed = false;
  const outcome = boundedCase(
    "sample case",
    { budgetMs: 40, unwindMs: 2000 },
    async (stage, cancelled) => {
      stage("start the daemon");
      stage("wait for the receipt");
      try {
        // Stands for a wait that ends only when the cancelled process is gone.
        await new Promise<never>((_, reject) => {
          cancelled.addEventListener("abort", () => reject(Error("daemon exited")));
        });
      } finally {
        closed = true;
      }
    },
    () => "Route events: [].",
  );
  expect(await settled(outcome)).toThrow(
    /^sample case did not finish within 40 ms\. Stages in order, the last one still open: start the daemon=\d+ms, wait for the receipt=\d+ms\. Route events: \[\]\. After cancelling, the case body stopped with: Error: daemon exited\.$/,
  );
  expect(closed).toBe(true);
}, 30000);
test("a case that ignores cancellation is reported as still running", async () => {
  const outcome = boundedCase("sample case", { budgetMs: 20, unwindMs: 30 }, (stage) => {
    stage("never settles");
    return new Promise<void>(() => {});
  });
  expect(await settled(outcome)).toThrow(/the case body was still running 30 ms later\.$/);
}, 30000);
test("a route observation that runs out names what it awaited and what arrived", async () => {
  const events = new Journal<object>();
  events.push({ kind: "route", status: { kind: "reachable" } });
  events.push({ kind: "sender" });
  const start = events.items.length;
  events.push({ kind: "receipt", receipt: { kind: "accepted", commandId: "other" } });
  expect(
    await settled(events.until(() => false, start, 30, "the receipt for forge.account")),
  ).toThrow(
    'Route observation deadline exceeded after 30 ms waiting for the receipt for forge.account. Observed 1 items since the wait began; the last ones: ["receipt:accepted"]',
  );
  expect(await events.until((e) => "kind" in e && e.kind === "sender")).toEqual({ kind: "sender" });
}, 30000);
