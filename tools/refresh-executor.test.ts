import { expect, test } from "bun:test";
import { CommandReceiptSchema } from "@kraka/protocol";
import * as v from "valibot";
import { refreshExecutor } from "./fixtures/refresh-executor";
import { settled } from "./fixtures/settled";

const receipt = (commandId: string) =>
  v.parse(CommandReceiptSchema, {
    kind: "rejected",
    commandId,
    failure: { kind: "notFound" },
  });
const timedOut = (id: string) =>
  Error(`Command receipt for executor.refresh (${id}) on writer writer-1 timed out`);
function connections(
  answers: ((id: string) => Promise<{ receipt: ReturnType<typeof receipt> }>)[],
) {
  const sent: { method: string; payload: unknown; id: string }[] = [];
  let closed = 0;
  return {
    sent,
    closed: () => closed,
    async connect() {
      const answer = answers[sent.length];
      if (!answer) throw Error("Unexpected extra connection");
      return {
        send(method: string, payload: unknown, id = "") {
          sent.push({ method, payload, id });
          return answer(id);
        },
        close() {
          closed++;
        },
      };
    },
  };
}
const payload = { projectId: "project-1", instanceId: "codex-test" };

test("a receipt that outlasts one attempt is collected by a repeat with the same command ID", async () => {
  const peer = connections([
    async (id) => {
      throw timedOut(id);
    },
    async (id) => {
      throw timedOut(id);
    },
    async (id) => ({ receipt: receipt(id) }),
  ]);
  const clock = [0, 10000, 20000];
  const result = await refreshExecutor(payload, peer.connect, { now: () => clock.shift() ?? 0 });
  expect(peer.sent.map((s) => [s.method, s.payload])).toEqual([
    ["executor.refresh", payload],
    ["executor.refresh", payload],
    ["executor.refresh", payload],
  ]);
  expect(new Set(peer.sent.map((s) => s.id)).size).toBe(1);
  expect(result.receipt.commandId as string).toBe(peer.sent[0]?.id ?? "");
  // Every attempt closes its own connection, so a late receipt has nowhere to arrive.
  expect(peer.closed()).toBe(3);
}, 30000);
test("an answer within the first attempt uses one connection", async () => {
  const peer = connections([async (id) => ({ receipt: receipt(id) })]);
  await refreshExecutor(payload, peer.connect);
  expect([peer.sent.length, peer.closed()]).toEqual([1, 1]);
}, 30000);
test("a failure other than the receipt deadline is not repeated", async () => {
  const peer = connections([
    async () => {
      throw Error("Writer connection closed");
    },
  ]);
  expect(await settled(refreshExecutor(payload, peer.connect))).toThrow("Writer connection closed");
  expect([peer.sent.length, peer.closed()]).toEqual([1, 1]);
}, 30000);
test("a probe that outlasts its allowance fails with the attempts and the elapsed time", async () => {
  const always = async (id: string) => {
    throw timedOut(id);
  };
  const peer = connections([always, always, always]);
  const clock = [0, 10000, 20000, 30000];
  expect(
    await settled(refreshExecutor(payload, peer.connect, { now: () => clock.shift() ?? 0 })),
  ).toThrow(/had no receipt after 3 attempts over 30000 ms\. A probe may take 30000 ms\.$/);
  expect(peer.closed()).toBe(3);
}, 30000);
