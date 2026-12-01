import { expect, test } from "bun:test";
import * as v from "valibot";
import { rejection } from "../shared/settled";
import { answerActions } from "./tool-writer-scenario";
import { toolWriterScenarios } from "./tool-writer-scenarios";

const control = v.variant("action", [
  v.object({ action: v.literal("double"), n: v.number() }),
  v.object({ action: v.literal("fail") }),
  v.object({ action: v.literal("failOddly") }),
]);
function served() {
  const steps: unknown[] = [];
  const answer = answerActions(
    {
      perform(raw) {
        const message = v.parse(control, raw);
        steps.push("perform " + message.action);
        if (message.action === "fail") throw Error("the step refused");
        if (message.action === "failOddly") throw "not an error";
        return message.n * 2;
      },
      beforeClose: () => steps.push("let go"),
    },
    { close: async () => void steps.push("writer closed") },
    {
      publish: (event) => steps.push(event),
      disconnect: () => steps.push("left the channel"),
    },
  );
  return { steps, answer };
}

test("an action is acknowledged with what the scenario returned", async () => {
  const { steps, answer } = served();
  await answer({ id: "a", action: "double", n: 21 });
  expect(steps).toEqual(["perform double", { event: "ack", id: "a", result: 42 }]);
}, 30000);
test("an action that throws is answered with its reason and the writer stays open", async () => {
  const { steps, answer } = served();
  await answer({ id: "a", action: "fail" });
  await answer({ id: "b", action: "failOddly" });
  expect(steps).toEqual([
    "perform fail",
    { event: "error", id: "a", reason: "the step refused" },
    "perform failOddly",
    { event: "error", id: "b", reason: "fixture failure" },
  ]);
}, 30000);
test("an action the scenario does not know is answered with an error", async () => {
  const { steps, answer } = served();
  await answer({ id: "a", action: "unheard" });
  expect(steps).toHaveLength(1);
  expect(steps[0]).toMatchObject({ event: "error", id: "a" });
  expect(await rejection(answer({ action: "double", n: 1 }))).toBeInstanceOf(Error);
  expect(steps).toHaveLength(1);
}, 30000);
test("close lets the scenario go, closes the writer, acknowledges, then leaves the channel", async () => {
  const { steps, answer } = served();
  await answer({ id: "z", action: "close" });
  expect(steps).toEqual([
    "let go",
    "writer closed",
    { event: "ack", id: "z", result: true },
    "left the channel",
  ]);
}, 30000);
test("an action that finishes at once is acknowledged before anything it left waiting runs", async () => {
  const steps: unknown[] = [];
  // A stand-in wakes its reader by resolving a promise the reader awaits. The reader runs later,
  // and what it reports must come after the acknowledgement, as it did when each writer
  // acknowledged in the statement after the action.
  const woken = Promise.withResolvers<void>();
  void woken.promise.then(() => steps.push("the reader ran"));
  const answer = answerActions(
    {
      perform() {
        woken.resolve();
        return true;
      },
    },
    { close: async () => {} },
    { publish: (event) => steps.push(event), disconnect() {} },
  );
  await answer({ id: "a", action: "finish" });
  expect(steps).toEqual([{ event: "ack", id: "a", result: true }, "the reader ran"]);
}, 30000);
test("the actions a scenario finishes at once return their result, not a promise", () => {
  const started = (name: keyof typeof toolWriterScenarios) =>
    toolWriterScenarios[name]({ publish() {}, parameters: ["", "run"] });
  // One action of each scenario whose handler once was an async function. None needs a store.
  expect(started("executor-tools").perform({ action: "fence" })).toBe(true);
  expect(started("forge-publication").perform({ action: "holdResult", step: "push" })).toBe(true);
  expect(started("forge-watch").perform({ action: "holdResult", step: "push" })).toBe(true);
  expect(typeof started("forge-watch").perform({ action: "now" })).toBe("number");
}, 30000);
