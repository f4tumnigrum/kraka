import { expect, test } from "bun:test";
import * as v from "valibot";
import { ConnectionIdSchema, ThreadIdSchema } from "../ids";
import { FlowPeer, MAX_DEFERRED_NOTICES } from "./flow-peer";
import { decodeFrame, type WireMessage } from "./stream-codec";
import type { ControlMessage } from "./transport";

const epoch = v.parse(ConnectionIdSchema, "epoch");
const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });
const utf8 = {
  encode: (s: string) => encoder.encode(s),
  decode: (b: Uint8Array) => decoder.decode(b),
};

function peer(withFault: boolean) {
  const sent: ControlMessage[] = [];
  const state = { reading: true, faults: 0 };
  const flow = new FlowPeer(
    epoch,
    {
      utf8,
      now: () => 0,
      write(data: WireMessage) {
        if (!state.reading) return 0;
        const frame = decodeFrame(data, utf8);
        if (frame.lane === "control") sent.push(frame.message);
        return 1;
      },
      ...(withFault ? { fault: () => state.faults++ } : {}),
    },
    { data() {}, control() {}, discarded() {} },
  );
  return { flow, sent, state };
}
const usage = (version: number): ControlMessage => ({
  kind: "thread.usageChanged",
  threadId: v.parse(ThreadIdSchema, "thread"),
  version,
});

test("notices wait while the control queue is busy and only the latest per key is sent", () => {
  const { flow, sent, state } = peer(true);
  state.reading = false;
  flow.notify({ kind: "executor.listChanged" });
  flow.pump();
  for (let n = 1; n <= 50; n++) {
    flow.notify(usage(n), "usage");
    flow.notify({ kind: "executor.listChanged" });
  }
  expect(flow.deferredNotices).toBe(2);
  state.reading = true;
  flow.drain();
  flow.pump();
  expect(sent).toEqual([
    { kind: "executor.listChanged" },
    usage(50),
    { kind: "executor.listChanged" },
  ]);
  expect(state.faults).toBe(0);
});

test("a closed peer drops notices and controls without throwing when the owner contains faults", () => {
  const { flow, sent, state } = peer(true);
  flow.close();
  flow.notify({ kind: "project.listChanged" });
  flow.control({ kind: "project.listChanged" });
  flow.contained(() => {
    throw Error("late timer");
  })();
  expect(sent).toEqual([]);
  expect(state.faults).toBe(0);
  expect(flow.deferredNotices).toBe(0);
});

test("a full control queue faults the connection instead of throwing into the caller", () => {
  const { flow, state } = peer(true);
  state.reading = false;
  for (let n = 0; n < 200; n++) flow.control(usage(n));
  expect(state.faults).toBe(1);
  expect(() => flow.pump()).toThrow("Connection failed");
});

test("a burst of controls larger than the pending queue is written out while the socket accepts writes", () => {
  const { flow, sent, state } = peer(true);
  for (let n = 0; n < 200; n++) flow.control(usage(n));
  flow.pump();
  expect(state.faults).toBe(0);
  expect(sent).toEqual(Array.from({ length: 200 }, (_, n) => usage(n)));
});

test("too many distinct deferred notices fault the connection", () => {
  const { flow, state } = peer(true);
  state.reading = false;
  flow.control({ kind: "executor.listChanged" });
  flow.pump();
  for (let n = 0; n <= MAX_DEFERRED_NOTICES; n++) flow.notify(usage(n), `usage:${n}`);
  expect(state.faults).toBe(1);
  expect(flow.deferredNotices).toBe(0);
});

test("a contained callback that throws faults only its connection", () => {
  const { flow, state } = peer(true);
  const run = flow.contained(() => {
    throw Error("listener failed");
  });
  expect(() => run()).not.toThrow();
  expect(state.faults).toBe(1);
});

test("without a fault hook a full or closed queue still throws to the caller", () => {
  const { flow, state } = peer(false);
  state.reading = false;
  expect(() => {
    for (let n = 0; n < 200; n++) flow.control(usage(n));
  }).toThrow("Control queue full or closed");
  expect(() =>
    flow.contained(() => {
      throw Error("listener failed");
    })(),
  ).toThrow("listener failed");
});
