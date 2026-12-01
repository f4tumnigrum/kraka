import { expect, test } from "bun:test";
import type { EnvironmentStore } from "@kraka/environment";
import type { CommandId, CommandReceipt, SignedRequest, SubscriptionPage } from "@kraka/protocol";
import { writerProbe } from "./writer-probe";

const request = { method: "input.send" } as SignedRequest;
const receipt = { kind: "rejected" } as CommandReceipt;
const store = {} as EnvironmentStore;

// The silent form of a point is what the daemon did when the point was an optional field and
// nobody had set it.
test("a writer without a probe passes every point straight through", async () => {
  const probe = writerProbe();
  expect(probe.locked()).toBeUndefined();
  expect(probe.opened(store)).toBeUndefined();
  expect(await probe.beforeDispatch("thread" as never)).toBeUndefined();
  expect(probe.update({} as never)).toBeUndefined();
  expect(probe.committed(request, receipt)).toBeUndefined();
  expect(probe.threadCommand(request, store)).toBeNull();
  const page = {} as SubscriptionPage;
  expect(probe.inspectPage(page)).toBe(page);
  const calls: string[] = [];
  probe.beforeTodo("command" as CommandId, () => void calls.push("proceed"));
  probe.beforeInputReceipt(request, receipt, () => void calls.push("deliver"));
  expect(calls).toEqual(["proceed", "deliver"]);
  expect(probe.settingReply(request as never, () => receipt)).toBe(receipt);
  // The seven points whose absence means something stay absent.
  expect(Object.keys(probe).sort()).toEqual([
    "beforeDispatch",
    "beforeInputReceipt",
    "beforeTodo",
    "committed",
    "inspectPage",
    "locked",
    "opened",
    "settingReply",
    "threadCommand",
    "update",
  ]);
}, 5000);

test("a given point replaces its silent form, and undefined counts as not given", () => {
  const fixture = () => null;
  const probe = writerProbe({
    threadCommand: () => receipt,
    browserFixture: fixture,
    beforeTodo: undefined,
    capture: undefined,
  });
  expect(probe.threadCommand(request, store)).toBe(receipt);
  expect(probe.browserFixture).toBe(fixture);
  let proceeded = false;
  probe.beforeTodo("command" as CommandId, () => {
    proceeded = true;
  });
  expect(proceeded).toBe(true);
  expect("capture" in probe).toBe(false);
}, 5000);
