import { expect, test } from "bun:test";
import type { DesktopIpcPush, DesktopIpcRequest, DesktopWorkReply } from "@kraka/protocol";
import type { IpcClient } from "./machines-service";
import { workGate, type GateContents, type GateFrame } from "./work-gate";

type Frame = GateFrame;
type Contents = GateContents<Frame> & { readonly sent: DesktopIpcPush[]; destroyed: boolean };

function contents(url: string): Contents {
  const sent: DesktopIpcPush[] = [];
  const made: Contents = {
    mainFrame: { url },
    sent,
    destroyed: false,
    isDestroyed: () => made.destroyed,
    send: (_channel, message) => {
      sent.push(message);
    },
  };
  return made;
}

function harness() {
  const calls: { client: IpcClient; request: DesktopIpcRequest; bytes: Uint8Array | null }[] = [];
  const forgotten: IpcClient[] = [];
  const lifecycles = new Map<Contents, () => void>();
  const windows = new Set<Contents>();
  const gate = workGate<Frame, Contents>({
    channel: "kraka:work-push",
    isPage: (url) => url.startsWith("kraka://app/"),
    isWindow: (each) => windows.has(each),
    service: {
      handle: async (client, request, bytes) => {
        calls.push({ client, request, bytes });
        client.push({ machine: "local", work: { kind: "cache.reset", revision: 0, cache: {} } });
        return { kind: "done", value: null };
      },
      forget: (client) => {
        forgotten.push(client);
      },
    },
    watch: (each, forget) => {
      lifecycles.set(each, forget);
    },
  });
  return { gate, calls, forgotten, lifecycles, windows };
}

test("only the main frame of a registered app window may reach the service", async () => {
  const { gate, calls, windows } = harness();
  const own = contents("kraka://app/index.html");
  windows.add(own);
  const stranger = contents("kraka://app/index.html");
  const foreign = contents("https://elsewhere.example/");
  windows.add(foreign);
  const attach = { machine: "local", work: { kind: "attach" } };
  await expect(
    gate({ sender: stranger, senderFrame: stranger.mainFrame }, attach),
  ).rejects.toThrow();
  await expect(gate({ sender: foreign, senderFrame: foreign.mainFrame }, attach)).rejects.toThrow();
  await expect(gate({ sender: own, senderFrame: null }, attach)).rejects.toThrow();
  await expect(
    gate({ sender: own, senderFrame: { url: "kraka://app/index.html" } }, attach),
  ).rejects.toThrow();
  expect(calls).toHaveLength(0);
  expect(await gate({ sender: own, senderFrame: own.mainFrame }, attach)).toEqual({
    kind: "done",
    value: null,
  });
  expect(calls.map((call) => call.request)).toEqual([
    { machine: "local", work: { kind: "attach" } },
  ]);
  expect(own.sent).toEqual([
    { machine: "local", work: { kind: "cache.reset", revision: 0, cache: {} } },
  ]);
});

test("malformed messages and stray bytes are refused before the service sees them", async () => {
  const { gate, calls, windows } = harness();
  const own = contents("kraka://app/");
  windows.add(own);
  const event = { sender: own, senderFrame: own.mainFrame };
  const refused: DesktopWorkReply = { kind: "failed", failure: "refused" };
  const work = (request: object) => ({ machine: "local", work: request });
  const chunk = work({ kind: "upload.chunk", upload: "u1", byteLength: 4 });
  expect(
    await gate(event, work({ kind: "rpc", method: "subscription.close", payload: {} })),
  ).toEqual(refused);
  expect(await gate(event, { kind: "attach" })).toEqual(refused);
  expect(await gate(event, { machine: "../x", work: { kind: "attach" } })).toEqual(refused);
  expect(await gate(event, { machines: { kind: "remove" } })).toEqual(refused);
  expect(await gate(event, work({ kind: "attach" }), new Uint8Array(1))).toEqual(refused);
  expect(await gate(event, { machines: { kind: "watch" } }, new Uint8Array(1))).toEqual(refused);
  expect(await gate(event, chunk)).toEqual(refused);
  expect(await gate(event, chunk, new Uint8Array(3))).toEqual(refused);
  expect(await gate(event, chunk, [1, 2, 3, 4])).toEqual(refused);
  expect(calls).toHaveLength(0);
  await gate(event, chunk, new Uint8Array(4));
  expect(calls[0]?.bytes?.byteLength).toBe(4);
});

test("one client per window, forgotten when the window's lifecycle ends, silent once destroyed", async () => {
  const { gate, calls, forgotten, lifecycles, windows } = harness();
  const first = contents("kraka://app/");
  const second = contents("kraka://app/");
  windows.add(first).add(second);
  await gate(
    { sender: first, senderFrame: first.mainFrame },
    { machine: "local", work: { kind: "attach" } },
  );
  await gate({ sender: first, senderFrame: first.mainFrame }, { machines: { kind: "watch" } });
  await gate(
    { sender: second, senderFrame: second.mainFrame },
    { machine: "remote-b", work: { kind: "attach" } },
  );
  expect(calls[0]?.client).toBe(calls[1]?.client as IpcClient);
  expect(calls[2]?.client).not.toBe(calls[0]?.client as IpcClient);
  expect(lifecycles.size).toBe(2);
  lifecycles.get(first)?.();
  expect(forgotten).toEqual([calls[0]?.client as IpcClient]);
  first.destroyed = true;
  calls[0]?.client.push({
    machine: "local",
    work: { kind: "cache.reset", revision: 1, cache: {} },
  });
  expect(first.sent).toHaveLength(2);
});
