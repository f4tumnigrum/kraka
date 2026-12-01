import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import type { ContextOperation, Round, ThreadId, TodoRequest } from "@kraka/protocol";
import { SqliteThreadCache } from "@kraka/cli-client";
import { peerLedger } from "./codex-turn";
import { accepted } from "../common/writer-fixture";
import { Journal } from "../shared/journal";
import type { PatchHost } from "../worktree/round-patch";
import { connectReplica } from "../common/thread-resume";
import type { AdvertisedActions } from "./codex-session-peer";

/** A second signed device that records every installed context operation, round and todo. */
export async function sessionDevice(s: PatchHost, threadId: ThreadId, minor: 1 | 3 = 1) {
  const cache = new SqliteThreadCache(join(s.dir, crypto.randomUUID() + ".sqlite"), "session");
  const operations = new Journal<ContextOperation>(),
    rounds = new Journal<Round>(),
    todos = new Journal<TodoRequest>();
  try {
    const socket = await connectReplica(
      s.f.instance.endpoint,
      s.pair.identity,
      s.pair.owner,
      cache,
      {
        minor,
        installed() {
          const view = cache.read();
          for (const operation of Object.values(view.contextOperations ?? {}))
            operations.push(operation);
          for (const { row } of Object.values(view.rows))
            if (row?.objectType === "round") rounds.push(row.value);
            else if (row?.objectType === "todoRequest") todos.push(row.value);
        },
      },
    );
    try {
      assert.equal((await (await socket.client.open(threadId, null)).receipt).kind, "accepted");
    } catch (error) {
      await socket.close();
      throw error;
    }
    return {
      operations,
      rounds,
      todos,
      rpc: socket.client.rpc.bind(socket.client),
      client: socket.client,
      async close() {
        await socket.close();
        cache.close();
      },
    };
  } catch (error) {
    cache.close();
    throw error;
  }
}
/**
 * A registration without a host secret is visible to the paired device as well as the local owner,
 * so the device can ask for the session operations that resolve this instance.
 */
export async function shareInstance(s: PatchHost, requests: readonly string[] | AdvertisedActions) {
  const base = s.f.registration;
  const registration = {
    ...base,
    credential: null,
    driver: {
      ...base.driver,
      variables: Object.fromEntries(
        Object.entries(base.driver.variables).filter(([, value]) => value.kind === "literal"),
      ),
    },
  };
  const configure = async (expectedVersion: string, changes: object = {}) =>
    accepted(
      (
        await s.client.send("executor.configure", {
          registration: { ...registration, ...changes },
          expectedVersion,
        })
      ).receipt,
      "executorConfigured",
    );
  await configure("1", { permission: { ceiling: "ask", selected: "ask" } });
  return { configure, refreshed: await advertise(s, requests) };
}
/** Switch optional native methods on for the next probe and return the refreshed instance. */
export async function advertise(s: PatchHost, requests: readonly string[] | AdvertisedActions) {
  writeFileSync(
    join(s.dir, "session-actions.json"),
    JSON.stringify(
      "notices" in requests ? requests : { requests, notices: ["thread/tokenUsage/updated"] },
    ),
  );
  return accepted(
    (
      await s.client.send("executor.refresh", {
        projectId: s.f.project.id,
        instanceId: s.f.registration.instanceId,
        force: true,
      })
    ).receipt,
    "executorRefreshed",
  );
}
/** Native requests the peer received, by method and target thread. */
export function nativeCalls(s: PatchHost, method: string) {
  return peerLedger(join(s.dir, "peer.jsonl"))
    .rows()
    .filter((row) => row.event === method);
}
const history = v.object({
  session: v.string(),
  turns: v.array(v.looseObject({ id: v.string() })),
  forkedFromId: v.optional(v.string()),
});
export function nativeHistory(s: PatchHost, session: string) {
  const saved = v.parse(history, JSON.parse(readFileSync(join(s.dir, session + ".json"), "utf8")));
  return { ...saved, turns: saved.turns.map((turn) => turn.id) };
}
