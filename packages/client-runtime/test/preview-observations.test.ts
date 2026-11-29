import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  ConnectionIdSchema,
  ContentTransferIdSchema,
  EnvironmentGenerationSchema,
  PreviewAddressSchema,
  PreviewFrameNumberSchema,
  PreviewStateVersionSchema,
  PreviewTabSnapshotSchema,
  REQUEST_METHODS,
  SignedRequestSchema,
  SubscriptionIdSchema,
  type CommandReceipt,
  type PreviewFrame,
  type PreviewTabSnapshot,
  type TransportFrame,
} from "@kraka/protocol";
import { FlowPeer } from "@kraka/protocol";
import { PreviewObservations, type PreviewUpdate } from "../src/preview-observations";

const address = v.parse(PreviewAddressSchema, {
  environmentId: "environment",
  environmentGeneration: v.parse(
    EnvironmentGenerationSchema,
    "d244f6ea-aff7-4b14-9129-59858bf19c1a",
  ),
  threadId: "thread",
  host: { kind: "environmentBrowser" },
  hostGeneration: "browser-host",
  tabId: "c0596ed5-4886-43cb-8733-54cc228fd0c4",
});
const subscriptionId = v.parse(SubscriptionIdSchema, "preview-subscription");
const snapshot = v.parse(PreviewTabSnapshotSchema, {
  address,
  stateVersion: "1",
  title: "http://127.0.0.1:3000",
  profile: { environmentId: "environment", host: address.host, profileId: "default" },
  availability: "available",
  visibility: "visible",
  viewport: { width: 800, height: 600 },
  navigation: { kind: "idle" },
  control: { epoch: "1", owner: { kind: "unclaimed" } },
});

function openRequest(): Extract<
  v.InferOutput<typeof SignedRequestSchema>,
  { method: "preview.watch" }
> {
  return v.parse(REQUEST_METHODS.watchPreview.schema, {
    kind: "signedRequest",
    protocolVersion: { major: 1, minor: 0 },
    environmentId: "environment",
    connectionId: "connection",
    challengeId: "challenge",
    challenge: "A".repeat(43),
    signer: { kind: "device", deviceId: "device", keyId: "key" },
    sequence: 1,
    commandId: "watch",
    method: "preview.watch",
    payload: { address, subscriptionId, streamId: 1 },
    signature: "A".repeat(86),
  });
}

function observations(installed: PreviewUpdate[], acknowledgements: PreviewFrame[]) {
  const epoch = v.parse(ConnectionIdSchema, "connection");
  const peer = new FlowPeer(
    epoch,
    {
      utf8: {
        encode: (value) => new TextEncoder().encode(value),
        decode: (value) => new TextDecoder("utf-8", { fatal: true }).decode(value),
      },
      now: () => 1,
      write: () => 1,
    },
    { control() {}, data() {}, discarded() {} },
  );
  const reader = new PreviewObservations(
    peer,
    (update) => installed.push(update),
    (_address, _subscription, through) =>
      acknowledgements.push({
        address,
        subscriptionId,
        frameNumber: v.parse(PreviewFrameNumberSchema, through),
        sampledAt: 1,
        byteLength: 4,
        content: v.parse(ContentTransferIdSchema, "content"),
      }),
    () => {},
    async () => [snapshot],
  );
  return { peer, reader };
}

test("a complete preview frame is installed before its application acknowledgement", () => {
  const installed: PreviewUpdate[] = [];
  const acknowledgements: PreviewFrame[] = [];
  const { peer, reader } = observations(installed, acknowledgements);
  const request = openRequest();
  reader.open(request);
  const receipt: CommandReceipt = {
    kind: "accepted",
    commandId: request.commandId,
    result: { kind: "subscriptionOpened", subscriptionId, streamId: 1 },
  };
  reader.bind(request, receipt);
  const frame = v.parse(ContentTransferIdSchema, "content");
  const descriptor: Extract<TransportFrame, { lane: "data" }> = {
    lane: "data",
    epoch: v.parse(ConnectionIdSchema, "connection"),
    streamId: 1,
    offsetBytes: 0,
    message: {
      kind: "preview.frame",
      address,
      subscriptionId,
      frameNumber: v.parse(PreviewFrameNumberSchema, "1"),
      sampledAt: 1,
      byteLength: 4,
      content: frame,
    },
  };
  peer.receive.receive(descriptor, 100);
  expect(reader.data(descriptor, 100)).toBe(true);
  expect(acknowledgements).toEqual([]);
  const bytes: Extract<TransportFrame, { lane: "data" }> = {
    lane: "data",
    epoch: v.parse(ConnectionIdSchema, "connection"),
    streamId: 1,
    offsetBytes: 100,
    message: {
      kind: "content.chunk",
      transferId: frame,
      offsetBytes: 0,
      byteLength: 4,
      payloadEncoding: "binary",
    },
    payload: new Uint8Array([137, 80, 78, 71]),
  };
  peer.receive.receive(bytes, 20);
  expect(reader.data(bytes, 20)).toBe(true);
  expect(installed).toEqual([
    expect.objectContaining({
      kind: "frame",
      frame: expect.objectContaining({ frameNumber: "1" }),
      bytes: new Uint8Array([137, 80, 78, 71]),
    }),
  ]);
  expect(acknowledgements).toHaveLength(1);
});

test("closing a preview subscription discards later frames", () => {
  const { reader } = observations([], []);
  const request = openRequest();
  reader.open(request);
  reader.drop(1);
  expect(
    reader.data(
      {
        lane: "data",
        epoch: v.parse(ConnectionIdSchema, "connection"),
        streamId: 1,
        offsetBytes: 0,
        message: {
          kind: "preview.frame",
          address,
          subscriptionId,
          frameNumber: v.parse(PreviewFrameNumberSchema, "1"),
          sampledAt: 1,
          byteLength: 4,
          content: v.parse(ContentTransferIdSchema, "content"),
        },
      },
      100,
    ),
  ).toBe(false);
});

test("a state version gap triggers a fresh snapshot read", async () => {
  const installed: PreviewUpdate[] = [];
  let rereads = 0;
  const refreshed = Promise.withResolvers<void>();
  const installedVersion = Promise.withResolvers<void>();
  const peer = new FlowPeer(
    v.parse(ConnectionIdSchema, "connection"),
    {
      utf8: {
        encode: (value) => new TextEncoder().encode(value),
        decode: (value) => new TextDecoder().decode(value),
      },
      now: () => 1,
      write: () => 1,
    },
    { control() {}, data() {}, discarded() {} },
  );
  const reader = new PreviewObservations(
    peer,
    (update) => {
      installed.push(update);
      if (update.kind === "state" && update.snapshot.stateVersion === "3")
        installedVersion.resolve();
    },
    () => {},
    () => {},
    async () => {
      rereads++;
      refreshed.resolve();
      return [
        v.parse(PreviewTabSnapshotSchema, {
          ...snapshot,
          stateVersion: v.parse(PreviewStateVersionSchema, "3"),
        }),
      ];
    },
  );
  const request = openRequest();
  reader.open(request);
  reader.bind(request, {
    kind: "accepted",
    commandId: request.commandId,
    result: { kind: "subscriptionOpened", subscriptionId, streamId: 1 },
  });
  reader.control({ kind: "preview.state", snapshot });
  reader.control({
    kind: "preview.state",
    snapshot: v.parse(PreviewTabSnapshotSchema, {
      ...snapshot,
      stateVersion: v.parse(PreviewStateVersionSchema, "3"),
    }),
  });
  await refreshed.promise;
  await installedVersion.promise;
  expect(rereads).toBe(1);
  expect(installed.at(-1)).toMatchObject({ kind: "state", snapshot: { stateVersion: "3" } });
});
