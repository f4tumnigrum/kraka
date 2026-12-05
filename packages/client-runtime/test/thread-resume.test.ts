import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  encodeFrame,
  SubscriptionIdSchema,
  ThreadIdSchema,
  type ControlMessage,
  type SignedRequest,
} from "@kraka/protocol";
import { fixtureSession } from "../../../tools/fixtures/shared/flow-session";
import { ThreadReplica } from "../src/thread-replica";
import { type ThreadCache, emptyThreadCache } from "../src/thread-pass";

const utf8 = {
  encode: (s: string) => new TextEncoder().encode(s),
  decode: (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b),
};
const threadId = v.parse(ThreadIdSchema, "thread");

async function endedWith(
  reason: Extract<ControlMessage, { kind: "subscription.ended" }>["reason"],
) {
  const f = fixtureSession("phone", "epoch", undefined, true);
  const cache = emptyThreadCache() as ThreadCache;
  const opened: Extract<SignedRequest, { method: "subscription.openThread" }>[] = [];
  const client = new ThreadReplica(
    f.hello,
    f.authorized,
    { utf8, now: () => performance.now(), write: () => 1 },
    {
      read: () => cache,
      store: { transact: async (edit) => edit(cache).result },
      async sign(method, payload) {
        const request = await f.request(method, payload);
        if (request.method === "subscription.openThread") opened.push(request);
        return request;
      },
      id: () => v.parse(SubscriptionIdSchema, crypto.randomUUID()),
    },
  );
  let offset = 0;
  const deliver = (message: ControlMessage) => {
    const wire = encodeFrame(
      { lane: "control", streamId: 0, epoch: f.hello.connectionId, offsetBytes: offset, message },
      utf8,
    );
    offset += typeof wire === "string" ? utf8.encode(wire).length : wire.length;
    client.peer.input(wire);
  };
  deliver(f.authorized);
  deliver(f.configuration);
  await client.ready;
  await client.open(threadId, null);
  const first = opened[0];
  if (!first) throw Error("Expected a thread open");
  deliver({
    kind: "accepted",
    commandId: first.commandId,
    result: {
      kind: "subscriptionOpened",
      subscriptionId: first.payload.subscriptionId,
      streamId: first.payload.streamId,
    },
  });
  deliver({ kind: "subscription.ended", subscriptionId: first.payload.subscriptionId, reason });
  for (let turn = 0; turn < 20 && opened.length < 2; turn++) await Bun.sleep(5);
  return opened;
}

test("a thread subscription the environment ended for its backlog is opened again", async () => {
  const opened = await endedWith("backlogExceeded");
  expect(opened).toHaveLength(2);
  expect(opened[1]?.payload.threadId).toBe(threadId);
  expect(opened[1]?.payload.subscriptionId).not.toBe(opened[0]?.payload.subscriptionId);
});

test("a thread subscription closed on request is not opened again", async () => {
  expect(await endedWith("clientClosed")).toHaveLength(1);
});
