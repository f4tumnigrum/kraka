import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  encodeFrame,
  ProjectIdSchema,
  SubscriptionIdSchema,
  type ControlMessage,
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

test("a subscription stream is allocated only after earlier command receipts arrive, and later commands wait for it", async () => {
  const f = fixtureSession("phone", "epoch", undefined, true);
  const cache = emptyThreadCache();
  const sent: { readonly kind: string; readonly commandId: string; readonly streamId?: number }[] =
    [];
  const client = new ThreadReplica(
    f.hello,
    f.authorized,
    {
      utf8,
      now: () => performance.now(),
      write(wire) {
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
  let offset = 0;
  const deliver = (message: unknown) => {
    const wire = encodeFrame(
      {
        lane: "control",
        streamId: 0,
        epoch: f.hello.connectionId,
        offsetBytes: offset,
        message,
      } as never,
      utf8,
    );
    offset += typeof wire === "string" ? utf8.encode(wire).length : wire.length;
    client.peer.input(wire);
  };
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
