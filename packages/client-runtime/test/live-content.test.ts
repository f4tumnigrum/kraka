import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  ContentTransferIdSchema,
  NativeItemIdSchema,
  RoundIdSchema,
  SubscriptionIdSchema,
  ThreadIdSchema,
  binarySource,
  decodeFrame,
  encodeFrame,
  type ControlMessage,
  type RoundLiveFrame,
  type ThreadUsageChanged,
  type TransportFrame,
} from "@kraka/protocol";
import { fixtureSession } from "../../../tools/fixtures/shared/flow-session";
import { Journal } from "../../../tools/fixtures/shared/journal";
import { ThreadReplica } from "../src/thread-replica";
import { emptyThreadCache } from "../src/thread-pass";

test("live frames on a thread subscription reach the host, are acknowledged and install nothing", async () => {
  const f = fixtureSession("phone", "epoch", undefined, true);
  const epoch = f.hello.connectionId;
  const utf8 = {
    encode: (s: string) => new TextEncoder().encode(s),
    decode: (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b),
  };
  const requests = new Journal<Extract<ControlMessage, { kind: "signedRequest" }>>();
  const live: RoundLiveFrame[] = [];
  let cache = emptyThreadCache(),
    controlOffset = 0,
    offset = 0,
    consumed = 0;
  const client = new ThreadReplica(
    f.hello,
    f.authorized,
    {
      utf8,
      now: () => performance.now(),
      write(wire) {
        const frame = decodeFrame(wire, utf8);
        if (frame.lane === "control" && frame.message.kind === "signedRequest")
          requests.push(frame.message);
        if (frame.lane === "window") consumed = frame.consumedBytes;
        return 1;
      },
    },
    {
      read: () => cache,
      store: {
        async transact(edit) {
          const { next, result } = edit(cache);
          cache = next;
          return result;
        },
      },
      sign: f.request,
      id: () => v.parse(SubscriptionIdSchema, "watcher"),
      live: (frame) => live.push(frame),
    },
  );
  function control(message: ControlMessage) {
    const wire = encodeFrame(
      { lane: "control", streamId: 0, epoch, offsetBytes: controlOffset, message },
      utf8,
    );
    controlOffset += typeof wire === "string" ? utf8.encode(wire).length : wire.length;
    client.peer.input(wire);
  }
  const data = (frame: Extract<TransportFrame, { lane: "data" }>) => {
    const wire = encodeFrame(frame, utf8);
    offset += typeof wire === "string" ? utf8.encode(wire).length : wire.length;
    client.peer.input(wire);
    client.peer.pump();
  };
  control(f.authorized);
  control(f.configuration);
  await client.ready;
  const threadId = v.parse(ThreadIdSchema, "thread");
  const opening = client.open(threadId, null);
  const request = await requests.until((r) => r.method === "subscription.openThread");
  if (request.method !== "subscription.openThread") throw Error("Expected a thread open");
  const { streamId, subscriptionId } = request.payload;
  control({
    kind: "accepted",
    commandId: request.commandId,
    result: { kind: "subscriptionOpened", streamId, subscriptionId },
  });
  await opening;
  const before = JSON.stringify(cache);

  const frame = (fields: Partial<RoundLiveFrame>): RoundLiveFrame => ({
    kind: "round.live",
    subscriptionId,
    threadId,
    roundId: v.parse(RoundIdSchema, "round"),
    attemptId: v.parse(AttemptIdSchema, "attempt"),
    itemId: v.parse(NativeItemIdSchema, "item"),
    role: "assistant",
    offset: 0,
    text: "",
    final: false,
    ...fields,
  });
  const first = frame({ text: "Draft " });
  const second = frame({ offset: 6, text: "the notes", role: "reasoning" });
  data({ lane: "data", epoch, streamId, offsetBytes: offset, message: first });
  data({ lane: "data", epoch, streamId, offsetBytes: offset, message: second });
  data({
    lane: "data",
    epoch,
    streamId,
    offsetBytes: offset,
    message: frame({ subscriptionId: v.parse(SubscriptionIdSchema, "another") }),
  });
  expect(live).toEqual([first, second]);
  expect(consumed).toBe(offset);

  const whole = frame({ text: "Draft the notes. ".repeat(200), final: true });
  const bytes = utf8.encode(JSON.stringify(whole));
  const transferId = v.parse(ContentTransferIdSchema, "live-final");
  control({
    kind: "transport.content",
    transferId,
    streamId,
    encoding: "utf8Json",
    byteLength: bytes.length,
  });
  const chunk = binarySource({
    epoch,
    streamId,
    transferId,
    length: bytes.length,
    utf8,
    read: (start, length) => bytes.subarray(start, start + length),
  });
  for (let part = chunk(offset, 1024); part; part = chunk(offset, 1024)) data(part);
  expect(live).toEqual([first, second, whole]);
  expect(consumed).toBe(offset);
  expect(JSON.stringify(cache)).toBe(before);
  client.close();
}, 30000);

test("a usage change notice reaches the host and leaves the cache as it was", async () => {
  const f = fixtureSession("phone", "epoch", undefined, true);
  const epoch = f.hello.connectionId;
  const utf8 = {
    encode: (s: string) => new TextEncoder().encode(s),
    decode: (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b),
  };
  const notices: ThreadUsageChanged[] = [];
  const kinds: string[] = [];
  let cache = emptyThreadCache(),
    controlOffset = 0;
  const client = new ThreadReplica(
    f.hello,
    f.authorized,
    { utf8, now: () => performance.now(), write: () => 1 },
    {
      read: () => cache,
      store: {
        async transact(edit) {
          const { next, result } = edit(cache);
          cache = next;
          return result;
        },
      },
      sign: f.request,
      id: () => v.parse(SubscriptionIdSchema, "watcher"),
      usageChanged: (notice) => notices.push(notice),
      received: (kind) => kinds.push(kind),
    },
  );
  function control(message: ControlMessage) {
    const wire = encodeFrame(
      { lane: "control", streamId: 0, epoch, offsetBytes: controlOffset, message },
      utf8,
    );
    controlOffset += typeof wire === "string" ? utf8.encode(wire).length : wire.length;
    client.peer.input(wire);
  }
  control(f.authorized);
  control(f.configuration);
  await client.ready;
  const before = JSON.stringify(cache);
  const notice: ThreadUsageChanged = {
    kind: "thread.usageChanged",
    threadId: v.parse(ThreadIdSchema, "thread"),
    version: 3,
  };
  control(notice);
  control({ ...notice, version: 4 });
  expect(notices).toEqual([notice, { ...notice, version: 4 }]);
  expect(kinds).toEqual(["thread.usageChanged", "thread.usageChanged"]);
  expect(JSON.stringify(cache)).toBe(before);
}, 5000);
