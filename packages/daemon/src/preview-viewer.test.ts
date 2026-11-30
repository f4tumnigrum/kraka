import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  ConnectionIdSchema,
  FlowPeer,
  PreviewFrameNumberSchema,
  PreviewTabSnapshotSchema,
  PreviewWatchSchema,
  decodeFrame,
  type TransportFrame,
} from "@kraka/protocol";
import type { PreviewLoadingHost } from "@kraka/environment";
import { PreviewViewer } from "./preview-viewer";

const address = {
  environmentId: "environment",
  environmentGeneration: "d244f6ea-aff7-4b14-9129-59858bf19c1a",
  threadId: "thread",
  host: { kind: "environmentBrowser" },
  hostGeneration: "browser-process",
  tabId: "c0596ed5-4886-43cb-8733-54cc228fd0c4",
};
const tab = (stateVersion: string, control: unknown) =>
  v.parse(PreviewTabSnapshotSchema, {
    address,
    stateVersion,
    title: "page",
    profile: { environmentId: "environment", host: address.host, profileId: "default" },
    availability: "available",
    visibility: "visible",
    navigation: {
      kind: "success",
      navigationId: "navigation",
      requestedUrl: "http://127.0.0.1:3000/",
      accessUrl: "http://127.0.0.1:3000/",
      sampledAt: 1,
    },
    control,
  });
const executorControl = {
  epoch: "1",
  owner: { kind: "executor", instanceId: "primary", attemptId: "attempt" },
};
const humanControl = {
  epoch: "2",
  owner: { kind: "human", deviceId: "phone", connectionId: "phone-connection" },
};
const utf8 = {
  encode: (text: string) => new TextEncoder().encode(text),
  decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
};

function watcher(host: PreviewLoadingHost, name: string) {
  const written: TransportFrame[] = [];
  const peer = new FlowPeer(
    v.parse(ConnectionIdSchema, crypto.randomUUID()),
    {
      utf8,
      now: () => performance.now(),
      write(data) {
        written.push(decodeFrame(data, utf8));
        return 1;
      },
    },
    { control() {}, data() {}, discarded() {} },
  );
  const open = v.parse(PreviewWatchSchema, { address, subscriptionId: name, streamId: 1 });
  const viewer = new PreviewViewer(
    open,
    tab("1", executorControl),
    host,
    peer,
    () => {},
    () => {},
  );
  const frames = () =>
    written.flatMap((frame) =>
      frame.lane === "data" && !("payload" in frame) && frame.message.kind === "preview.frame"
        ? [frame.message]
        : [],
    );
  const ended = () =>
    written.some(
      (frame) => frame.lane === "control" && frame.message.kind === "subscription.ended",
    );
  return {
    viewer,
    frames,
    ended,
    pump: () => peer.pump(),
    ack: (number: string) => viewer.ack(v.parse(PreviewFrameNumberSchema, number)),
  };
}

test("a second viewer keeps its own progress through a takeover and a handback", async () => {
  let captures = 0;
  const host: PreviewLoadingHost = {
    async open() {
      return { viewport: { width: 800, height: 600 } };
    },
    async navigate() {
      throw Error("Not navigated here");
    },
    async resize({ viewport }) {
      return viewport;
    },
    async capture() {
      return { bytes: Uint8Array.of(++captures, 2, 3, 4), sampledAt: captures };
    },
    async close() {},
  };
  const stalled = watcher(host, "stalled");
  const reader = watcher(host, "reader");
  try {
    await stalled.viewer.start(() => {});
    await reader.viewer.start(() => {});
    stalled.pump();
    reader.pump();
    expect(stalled.frames().map((frame) => frame.frameNumber as string)).toEqual(["1"]);
    expect(reader.frames().map((frame) => frame.frameNumber as string)).toEqual(["1"]);
    // Only the reader acknowledges. The other viewer's unanswered frame is its own affair.
    expect(reader.ack("1")).toBe(true);

    for (const snapshot of [tab("2", humanControl), tab("3", { ...executorControl, epoch: "3" })]) {
      stalled.viewer.update(snapshot);
      reader.viewer.update(snapshot);
      await Bun.sleep(0);
      stalled.pump();
      reader.pump();
    }
    expect(reader.frames().map((frame) => frame.frameNumber as string)).toEqual(["1", "2"]);
    expect(stalled.frames().map((frame) => frame.frameNumber as string)).toEqual(["1"]);

    // A picture a read named by reference goes out as the reader's next frame, never dropped.
    const promised = reader.viewer.deliver({ bytes: Uint8Array.of(9, 9, 9), sampledAt: 99 });
    expect(reader.ack("2")).toBe(true);
    reader.pump();
    expect(reader.frames().at(-1)).toMatchObject({
      frameNumber: "3",
      content: promised,
      byteLength: 3,
      sampledAt: 99,
    });
    expect(reader.ack("3")).toBe(true);

    // The stalled viewer still holds frame 1 and takes up from the latest picture once it answers.
    expect(stalled.ack("2")).toBe(false);
    expect(stalled.ack("1")).toBe(true);
    stalled.pump();
    expect(stalled.frames().map((frame) => frame.frameNumber as string)).toEqual(["1", "2"]);
    expect(stalled.ended()).toBe(false);
    expect(reader.ended()).toBe(false);
  } finally {
    stalled.viewer.end("clientClosed");
    reader.viewer.end("clientClosed");
  }
});
