import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  ControlMessageSchema,
  FlowPeer,
  ProjectIdSchema,
  SERVER_STREAM_FLOOR,
  SERVER_STREAMS_MINOR,
  SubscriptionIdSchema,
  sendLogicalContent,
  type ControlMessage,
  type WireMessage,
} from "@kraka/protocol";
import { fixtureSession } from "../../../tools/fixtures/shared/flow-session";
import { ThreadReplica } from "../src/thread-replica";
import { emptyThreadCache } from "../src/thread-pass";

const utf8 = {
  encode: (s: string) => new TextEncoder().encode(s),
  decode: (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b),
};
const projectId = v.parse(ProjectIdSchema, "project");
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
type Sent = { readonly kind: string; readonly commandId: string; readonly streamId?: number };

function harness(minor: number) {
  const f = fixtureSession("phone", "epoch", undefined, true, minor);
  const cache = emptyThreadCache();
  const sent: Sent[] = [];
  const toServer: WireMessage[] = [];
  const client = new ThreadReplica(
    f.hello,
    f.authorized,
    {
      utf8,
      now: () => performance.now(),
      write(wire) {
        toServer.push(wire);
        if (typeof wire === "string") {
          const frame: { message?: ControlMessage & { payload?: { streamId?: number } } } =
            JSON.parse(wire);
          const message = frame.message;
          if (message !== undefined && "method" in message && "commandId" in message)
            sent.push({
              kind: String(message.method),
              commandId: String(message.commandId),
              ...(message.payload?.streamId === undefined
                ? {}
                : { streamId: message.payload.streamId }),
            });
        }
        return 1;
      },
    },
    {
      read: () => cache,
      store: { transact: async (edit) => edit(cache).result },
      sign: (method, payload) => f.request(method, payload),
      id: () => v.parse(SubscriptionIdSchema, crypto.randomUUID()),
    },
  );
  const server = new FlowPeer(
    f.hello.connectionId,
    {
      utf8,
      now: () => performance.now(),
      write(wire) {
        client.peer.input(wire);
        return 1;
      },
    },
    { control: () => {}, data: () => {}, discarded: () => {} },
  );
  if (minor >= SERVER_STREAMS_MINOR) server.send.chooseFromTop();
  const deliver = (message: unknown) => {
    server.control(v.parse(ControlMessageSchema, message));
    server.pump();
  };
  const flush = () => {
    for (const wire of toServer.splice(0)) server.input(wire);
    server.pump();
  };
  return { f, client, server, sent, deliver, flush };
}

test("from minor 14 a subscription opens while a large command receipt is still streaming on a server-chosen stream", async () => {
  const { f, client, server, sent, deliver, flush } = harness(SERVER_STREAMS_MINOR);
  deliver(f.authorized);
  deliver(f.configuration);
  await client.ready;
  const listed = client.rpc("project.list", {});
  await tick();
  const first = sent[0];
  if (first === undefined) throw Error("No command was sent");
  const receipt = utf8.encode(
    JSON.stringify({
      kind: "accepted",
      commandId: first.commandId,
      result: { kind: "projectList", projects: [] },
    }),
  );
  const large = sendLogicalContent(server, receipt, first.commandId);
  if (large === undefined) throw Error("Missing stream");
  expect(large).toBeGreaterThanOrEqual(SERVER_STREAM_FLOOR);
  server.pump(1);
  expect(server.send.snapshot(large)?.sentBytes).toBe(0);
  const opened = await client.openList(projectId, null);
  await tick();
  expect(sent.map((held) => held.kind)).toEqual(["project.list", "subscription.openList"]);
  expect(sent[1]?.streamId).toBe(opened.streamId);
  expect(opened.streamId).toBe(1);
  expect(server.send.canOpen(opened.streamId)).toBe(true);
  server.pump();
  flush();
  expect((await listed).kind).toBe("accepted");
  void opened.receipt.catch(() => {});
  client.close();
}, 15000);

test("before minor 14 a subscription stream is allocated only after earlier command receipts arrive", async () => {
  const { f, client, sent, deliver } = harness(2);
  deliver(f.authorized);
  deliver(f.configuration);
  await client.ready;
  const listed = client.rpc("project.list", {});
  await tick();
  const opening = client.openList(projectId, null);
  await tick();
  expect(sent.map((held) => held.kind)).toEqual(["project.list"]);
  const first = sent[0];
  if (first === undefined) throw Error("No command was sent");
  deliver({
    kind: "accepted",
    commandId: first.commandId,
    result: { kind: "projectList", projects: [] },
  });
  expect((await listed).kind).toBe("accepted");
  const opened = await opening;
  const receipt = opened.receipt.then(
    () => "settled",
    () => "rejected",
  );
  const later = client.rpc("project.list", {});
  await tick();
  expect(sent.map((held) => held.kind)).toEqual([
    "project.list",
    "subscription.openList",
    "project.list",
  ]);
  expect(sent[1]?.streamId).toBe(opened.streamId);
  client.close();
  expect(
    await later.then(
      () => "settled",
      () => "rejected",
    ),
  ).toBe("rejected");
  expect(await receipt).toBe("rejected");
}, 15000);
