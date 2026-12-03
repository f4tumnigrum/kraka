import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  ConnectionIdSchema,
  FlowPeer,
  NativeItemIdSchema,
  RoundIdSchema,
  RoundLiveFrameSchema,
  SubscriptionIdSchema,
  SyncCursorSchema,
  SyncPassIdSchema,
  ThreadIdSchema,
  ThreadSchema,
  TRANSPORT_LIMITS,
  wireBytes,
  type ControlMessage,
  type RoundLiveFrame,
  type SubscriptionPage,
  type WireMessage,
} from "@kraka/protocol";
import { utf8 } from "@kraka/protocol/utf8";
import { LIVE_ITEM_REPLAY_LIMIT, LiveContent, type LiveDelta } from "./live-content";
import {
  LIVE_FINAL_LIMIT_BYTES,
  LIVE_QUEUE_LIMIT,
  SubscriptionWriter,
} from "./subscription-writer";

const threadId = v.parse(ThreadIdSchema, "thread");
const address = {
  threadId,
  roundId: v.parse(RoundIdSchema, "round"),
  attemptId: v.parse(AttemptIdSchema, "attempt"),
  itemId: v.parse(NativeItemIdSchema, "item"),
  role: "assistant" as const,
};
const delta = (offset: number, text: string, final = false, itemId = "item"): LiveDelta => ({
  ...address,
  itemId: v.parse(NativeItemIdSchema, itemId),
  offset,
  text,
  final,
});

function link() {
  const epoch = v.parse(ConnectionIdSchema, crypto.randomUUID());
  const subscriptionId = v.parse(SubscriptionIdSchema, crypto.randomUUID());
  const toClient: WireMessage[] = [],
    toServer: WireMessage[] = [];
  const port = (out: WireMessage[]) => ({
    utf8,
    now: () => performance.now(),
    write(data: WireMessage) {
      out.push(data);
      return 1;
    },
  });
  const server = new FlowPeer(epoch, port(toClient), {
    control() {},
    data() {},
    discarded() {},
  });
  const controls: ControlMessage[] = [],
    order: string[] = [],
    live: RoundLiveFrame[] = [],
    pages: SubscriptionPage[] = [],
    sizes: number[] = [];
  let reading = true;
  const unread: [number, number][] = [];
  let transfer: { parts: Uint8Array[]; length: number; received: number } | null = null;
  const take = (message: unknown) => {
    const frame = v.safeParse(RoundLiveFrameSchema, message);
    if (frame.success) {
      live.push(frame.output);
      order.push(frame.output.final ? "final" : "delta");
    } else {
      pages.push(message as SubscriptionPage);
      order.push("page");
    }
  };
  const client = new FlowPeer(epoch, port(toServer), {
    control(message) {
      controls.push(message);
      if (message.kind === "subscription.seal") order.push("seal");
      if (message.kind !== "transport.content") return;
      client.receive.declare(message.streamId, message.transferId, message.byteLength);
      transfer = { parts: [], length: message.byteLength, received: 0 };
    },
    data(frame, size) {
      sizes.push(size);
      if ("payload" in frame) {
        if (!transfer) throw Error("Undeclared content");
        transfer.parts.push(frame.payload.slice());
        transfer.received += frame.payload.length;
        if (transfer.received === transfer.length) {
          take(JSON.parse(utf8.decode(Buffer.concat(transfer.parts))));
          transfer = null;
        }
      } else take(frame.message);
      if (reading) client.control(client.receive.consume(frame.streamId, size));
      else unread.push([frame.streamId, size]);
    },
    discarded(id) {
      throw Error(`Stream ${id} was discarded`);
    },
  });
  let woken = 0;
  const writer = new SubscriptionWriter(server, subscriptionId, () => woken++);
  client.receive.open(writer.id);
  function settle() {
    for (let turn = 0; turn < 4000; turn++) {
      server.pump();
      client.pump();
      if (!toClient.length && !toServer.length) return;
      for (const data of toClient.splice(0)) client.input(data);
      for (const data of toServer.splice(0)) server.input(data);
    }
    throw Error("The link did not settle");
  }
  const cursor = (through: string) =>
    v.parse(SyncCursorSchema, {
      environmentId: "environment",
      databaseGeneration: "generation",
      visibilityGeneration: "visible",
      scope: { kind: "thread", threadId },
      shapeVersion: 12,
      through,
    });
  function pass(through: string, titles: string[]) {
    const passId = v.parse(SyncPassIdSchema, crypto.randomUUID());
    const head = cursor(through);
    return writer.offer({
      begin: {
        kind: "subscription.begin",
        subscriptionId,
        passId,
        base: null,
        through: head,
        mode: "replace",
      },
      pages: titles.map(
        (title, pageNumber): SubscriptionPage => ({
          kind: "subscription.page",
          subscriptionId,
          passId,
          through: head,
          pageNumber,
          pageCount: titles.length,
          changes: [
            {
              kind: "object.replace",
              object: {
                objectType: "thread",
                value: v.parse(ThreadSchema, {
                  id: threadId,
                  projectId: "project",
                  worktreeId: null,
                  title,
                  lineage: { kind: "root" },
                  version: "1",
                }),
              },
            },
          ],
        }),
      ),
    });
  }
  return {
    server,
    writer,
    subscriptionId,
    settle,
    pass,
    controls,
    order,
    live,
    pages,
    sizes,
    woke: () => woken,
    stopReading() {
      reading = false;
    },
    resumeReading() {
      reading = true;
      for (const [id, size] of unread.splice(0)) client.control(client.receive.consume(id, size));
    },
  };
}
const joined = (frames: readonly RoundLiveFrame[]) => {
  let text = "";
  for (const frame of frames) {
    if (frame.final) text = frame.text;
    else {
      expect(frame.offset).toBe(text.length);
      text += frame.text;
    }
  }
  return text;
};

test("deltas are coalesced, cut into whole frames at contiguous offsets, and never split a pair", () => {
  const f = link();
  const parts = [
    "Plain text. ",
    '"quoted"\n\tand\\escaped ',
    "漢字かな".repeat(120),
    "😀".repeat(400),
    "x".repeat(3000),
  ];
  let offset = 0;
  for (const part of parts) {
    f.writer.offerLive(delta(offset, part));
    offset += part.length;
  }
  expect(f.woke()).toBe(parts.length);
  f.settle();
  expect(joined(f.live)).toBe(parts.join(""));
  expect(f.live.length).toBeGreaterThan(5);
  expect(Math.max(...f.sizes)).toBeLessThanOrEqual(TRANSPORT_LIMITS.maxDataChunkBytes);
  for (const frame of f.live) {
    expect(frame).toMatchObject({ ...address, subscriptionId: f.subscriptionId, final: false });
    expect(/[\uD800-\uDFFF]/u.test(frame.text)).toBe(false);
    expect(frame.text.length).toBeGreaterThan(0);
  }
  expect(f.controls.filter((message) => message.kind === "transport.content")).toEqual([]);
}, 30000);

test("a long final arrives whole at offset 0, replaces queued deltas, and pages keep their pass", () => {
  const f = link();
  const whole = `${"Final answer. ".repeat(600)}終`;
  expect(f.pass("7", ["first", "y".repeat(3000)])).toBe(true);
  f.writer.offerLive(delta(0, "stale "));
  f.writer.offerLive(delta(6, "fragments"));
  f.writer.offerLive(delta(0, "other item", false, "second"));
  f.writer.offerLive(delta(0, whole, true));
  f.settle();
  expect(f.order).toEqual(["page", "page", "seal", "delta", "final"]);
  expect(f.pages.map((page) => page.pageNumber)).toEqual([0, 1]);
  expect(f.live).toEqual([
    {
      kind: "round.live",
      subscriptionId: f.subscriptionId,
      ...delta(0, "other item", false, "second"),
    },
    { kind: "round.live", subscriptionId: f.subscriptionId, ...delta(0, whole, true) },
  ]);
  expect(wireBytes(JSON.stringify(f.live[1]), utf8)).toBeGreaterThan(
    TRANSPORT_LIMITS.maxDataChunkBytes,
  );
  expect(f.controls.filter((message) => message.kind === "transport.content")).toHaveLength(2);

  f.writer.offerLive(delta(0, "next", false, "third"));
  expect(f.pass("8", ["second"])).toBe(true);
  f.writer.offerLive(delta(0, "z".repeat(LIVE_FINAL_LIMIT_BYTES), true, "too-long"));
  f.writer.offerLive(delta(0, "short", true, "fourth"));
  f.settle();
  expect(f.order.slice(5)).toEqual(["page", "seal", "delta", "final"]);
  expect(f.live.slice(2).map((frame) => [String(frame.itemId), frame.text, frame.final])).toEqual([
    ["third", "next", false],
    ["fourth", "short", true],
  ]);
  expect(f.controls.filter((message) => message.kind === "subscription.seal")).toHaveLength(2);
}, 30000);

test("a subscriber that stops reading loses the oldest deltas, never the pass, and nothing blocks", () => {
  const f = link();
  f.stopReading();
  const piece = "0123456789".repeat(100);
  let offset = 0;
  for (let n = 0; n < 200; n++) {
    f.writer.offerLive(delta(offset, piece));
    offset += piece.length;
    f.settle();
  }
  expect(offset).toBeGreaterThan(LIVE_QUEUE_LIMIT * 2);
  const sentWhileBlocked = f.live.length;
  expect(f.sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(
    TRANSPORT_LIMITS.initialFlowWindowBytes,
  );
  expect(f.pass("9", ["kept"])).toBe(true);
  f.settle();
  expect(f.pages).toEqual([]);

  f.resumeReading();
  f.settle();
  expect(f.pages.map((page) => page.changes.length)).toEqual([1]);
  expect(f.controls.filter((message) => message.kind === "subscription.seal")).toHaveLength(1);
  expect(f.controls.some((message) => message.kind === "subscription.ended")).toBe(false);
  const later = f.live.slice(sentWhileBlocked);
  const first = later[0];
  const before = f.live[sentWhileBlocked - 1];
  if (!first || !before) throw Error("Missing live frames");
  expect(first.offset).toBeGreaterThan(before.offset + before.text.length);
  let end = first.offset;
  for (const frame of later) {
    expect(frame.offset).toBe(end);
    end += frame.text.length;
  }
  expect(end).toBe(offset);
  expect(end - first.offset).toBeLessThanOrEqual(LIVE_QUEUE_LIMIT);
}, 30000);

test("the hub numbers each item's text, replays what a late subscriber missed, and survives a listener", () => {
  const hub = new LiveContent();
  const seen: LiveDelta[] = [],
    late: LiveDelta[] = [],
    elsewhere: LiveDelta[] = [];
  const part = (
    text: string,
    finalText: string | null = null,
    itemId = "item",
    role: LiveDelta["role"] = "assistant",
  ) =>
    hub.publish({ ...address, itemId: v.parse(NativeItemIdSchema, itemId), role, text, finalText });
  hub.subscribe(threadId, () => {
    throw Error("A broken listener");
  });
  const stop = hub.subscribe(threadId, (frame) => seen.push(frame));
  hub.subscribe(v.parse(ThreadIdSchema, "elsewhere"), (frame) => elsewhere.push(frame));
  part("Hel");
  part("");
  part("lo 😀");
  part("think", null, "item", "reasoning");
  part("long ".repeat(LIVE_ITEM_REPLAY_LIMIT / 4), null, "long");
  hub.subscribe(threadId, (frame) => late.push(frame));
  expect(late).toEqual([delta(0, "Hello 😀"), { ...delta(0, "think"), role: "reasoning" }]);
  part("!");
  part("", "Hello 😀!");
  part("again");
  stop();
  part(" unseen");
  expect(
    seen.map(({ itemId, role, offset, text, final }) => [
      String(itemId),
      String(role),
      offset,
      text.length,
      final,
    ]),
  ).toEqual([
    ["item", "assistant", 0, 3, false],
    ["item", "assistant", 3, 5, false],
    ["item", "reasoning", 0, 5, false],
    ["long", "assistant", 0, (LIVE_ITEM_REPLAY_LIMIT / 4) * 5, false],
    ["item", "assistant", 8, 1, false],
    ["item", "assistant", 0, 9, true],
    ["item", "assistant", 0, 5, false],
  ]);
  expect(late.at(-1)).toEqual(delta(5, " unseen"));
  expect(elsewhere).toEqual([]);

  hub.end(address.attemptId);
  const after: LiveDelta[] = [];
  hub.subscribe(threadId, (frame) => after.push(frame));
  expect(after).toEqual([]);
  part("fresh");
  expect(after).toEqual([delta(0, "fresh")]);
}, 30000);

test("a pass offered while the control queue is full of unsent controls is written out, not ended", () => {
  const l = link();
  let queued = 0;
  while (l.server.send.control({ kind: "executor.listChanged" })) queued++;
  expect(queued).toBeGreaterThan(0);
  expect(l.pass("1", ["first"])).toBe(true);
  l.settle();
  expect(l.controls.filter((c) => c.kind === "executor.listChanged")).toHaveLength(queued);
  expect(l.pages.map((page) => page.pageNumber)).toEqual([0]);
  expect(l.order.at(-1)).toBe("seal");
});
