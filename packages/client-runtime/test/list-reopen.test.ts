import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  encodeFrame,
  ProjectIdSchema,
  SubscriptionIdSchema,
  SyncCursorSchema,
  TRANSPORT_LIMITS,
  type ControlMessage,
  type SignedRequest,
} from "@kraka/protocol";
import { fixtureSession } from "../../../tools/fixtures/shared/flow-session";
import { ThreadReplica } from "../src/thread-replica";
import { scopeKey, type ThreadCache, emptyThreadCache } from "../src/thread-pass";

const utf8 = {
  encode: (s: string) => new TextEncoder().encode(s),
  decode: (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b),
};
const projectId = v.parse(ProjectIdSchema, "project");

/** Opens the project's list on a replica whose cache already holds `threads` list rows. */
async function reopenWith(threads: number) {
  const f = fixtureSession("phone", "epoch", undefined, true);
  const cursor = v.parse(SyncCursorSchema, {
    environmentId: f.hello.identity.id,
    databaseGeneration: "1",
    visibilityGeneration: "1",
    scope: { kind: "list", projectId },
    shapeVersion: 2,
    through: "7",
  });
  const listRows = Object.fromEntries(
    Array.from({ length: threads }, () => {
      const threadId = crypto.randomUUID();
      return [JSON.stringify(threadId), { threadId, version: "1" }];
    }),
  );
  const cache = {
    ...emptyThreadCache(),
    scopes: { [scopeKey(cursor)]: { cursor, members: {}, counts: null, listRows } },
  } as unknown as ThreadCache;
  const signed: Extract<SignedRequest, { method: "subscription.openList" }>[] = [];
  let declared = 0;
  const client = new ThreadReplica(
    f.hello,
    f.authorized,
    {
      utf8,
      now: () => performance.now(),
      write(wire) {
        // A request too large for one control frame is announced with its full length first.
        if (typeof wire === "string") {
          const frame: { message?: ControlMessage } = JSON.parse(wire);
          if (frame.message?.kind === "transport.content") declared += frame.message.byteLength;
        }
        return 1;
      },
    },
    {
      read: () => cache,
      store: { transact: async (edit) => edit(cache).result },
      async sign(method, payload) {
        const request = await f.request(method, payload);
        if (request.method === "subscription.openList") signed.push(request);
        return request;
      },
      id: () => v.parse(SubscriptionIdSchema, crypto.randomUUID()),
    },
  );
  let offset = 0;
  for (const message of [f.authorized, f.configuration]) {
    const wire = encodeFrame(
      { lane: "control", streamId: 0, epoch: f.hello.connectionId, offsetBytes: offset, message },
      utf8,
    );
    offset += typeof wire === "string" ? utf8.encode(wire).length : wire.length;
    client.peer.input(wire);
  }
  await client.ready;
  await client.openList(projectId, cursor);
  client.peer.pump();
  const [request] = signed;
  if (!request || signed.length !== 1) throw Error("Expected one list open");
  return { payload: request.payload, cursor, declared };
}

test("a cached list is reopened with its known rows while they fit one staged request", async () => {
  const { payload, cursor, declared } = await reopenWith(600);
  expect(payload.after).toEqual(cursor);
  expect(payload.knownThreads).toHaveLength(600);
  expect(declared).toBeGreaterThan(TRANSPORT_LIMITS.maxControlFrameBytes);
  expect(declared).toBeLessThanOrEqual(TRANSPORT_LIMITS.maxPendingDataBytes);
});

test("a cached list too large to name in one staged request is opened for a full snapshot", async () => {
  // A thousand UUID-named rows encode to about 70,000 bytes; the environment stages 57,344.
  const { payload, declared } = await reopenWith(1000);
  expect(payload.after).toBeNull();
  expect(payload.knownThreads).toEqual([]);
  expect(declared).toBeLessThanOrEqual(TRANSPORT_LIMITS.maxControlFrameBytes);
});
