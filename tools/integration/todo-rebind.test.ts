import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttemptIdSchema,
  HostInstanceIdSchema,
  TodoRequestSchema,
  type AdapterFamily,
  type Round,
  type TodoRequest,
} from "@kraka/protocol";
import {
  openStore,
  openWriter,
  readRound,
  type EnvironmentStore,
  freezeDelivery,
} from "@kraka/environment";
import { withState } from "../fixtures/shared/replay-process";
import { message, native, round, source, thread, todoFor } from "../fixtures/thread/todo";

const lostReason = "native session closed: not resumable";
const service = JSON.stringify(["instance", "http://127.0.0.1:4096/", 4242, "service-token"]);
type Native = Parameters<EnvironmentStore["services"]["todos"]["open"]>[1];
/** The round of the shared fixture, delivered to one family at epoch 1. */
function seed(store: EnvironmentStore, family: AdapterFamily, phase?: Round["attempt"]["phase"]) {
  const seeded = phase ? { ...round, attempt: { ...round.attempt, phase } } : round;
  store.db.transaction(() => {
    store.db.run("INSERT INTO threads VALUES(?,?)", [thread.id, JSON.stringify(thread)]);
    store.db.run("INSERT INTO rounds VALUES(?,?,'person')", [seeded.id, JSON.stringify(seeded)]);
    store.db.run("INSERT INTO messages VALUES(?,?)", [message.id, JSON.stringify(message)]);
    store.db.run("INSERT INTO deliveries VALUES(?,?,1,NULL)", [
      seeded.attempt.deliveryId,
      seeded.id,
    ]);
    freezeDelivery(store, {
      ...seeded.attempt,
      target: { ...native, family },
      messageVersion: message.version,
      input: { id: message.id, text: message.text, references: [], attachments: [] },
      parts: [],
    });
    store.sync.record([
      { objectType: "thread", value: thread },
      { objectType: "round", value: seeded },
      { objectType: "message", value: message },
    ]);
  })();
}
const callback = (family: AdapterFamily, epoch: number, extra: Partial<Native> = {}): Native => ({
  instanceId: native.instanceId,
  family,
  epoch,
  attemptId: round.attempt.attemptId,
  send: async (answer) => answer.deliveryId,
  ...extra,
});
async function withStore(body: (open: () => EnvironmentStore) => Promise<void> | void) {
  await withState(async (dir) => {
    const lock = await openWriter(
      dir,
      v.parse(HostInstanceIdSchema, crypto.randomUUID()),
      performance.now() + 3000,
    );
    if (lock.kind !== "writer") throw Error("Missing writer");
    let store: EnvironmentStore | undefined;
    try {
      await body(() => {
        store?.db.close(true);
        store = openStore(lock.lease);
        return store;
      });
    } finally {
      store?.db.close(true);
      lock.close();
    }
  });
}
const saved = (store: EnvironmentStore, todo: TodoRequest) =>
  store.services.todos.get(todo.id)?.todo;

for (const family of ["replay", "codex", "opencode"] as const)
  test(`A ${family} request with no recorded running service expires at restart as before`, async () => {
    await withStore((open) => {
      let store = open();
      seed(store, family);
      const approval = todoFor("approval"),
        question = todoFor("question");
      // Neither family records a service that outlives the environment's own process.
      store.services.todos.open(approval, callback(family, 1));
      store.services.todos.open(question, callback(family, 1));
      store = open();
      for (const todo of [approval, question]) {
        expect(saved(store, todo)).toEqual({
          ...todo,
          version: v.parse(TodoRequestSchema.entries.version, "2"),
          state: { kind: "expired", reason: lostReason },
        });
        expect(store.services.todos.isLive(todo)).toBe(false);
      }
      expect(store.services.todos.held(round.id)).toEqual([]);
      // Nothing can move an expired request, whatever evidence is offered.
      expect(
        store.services.todos.rebind(approval.id, callback(family, 2, { service }), {
          requestId: "native-approval",
          service,
        }),
      ).toBeNull();
      expect(saved(store, approval)?.state.kind).toBe("expired");
    });
  }, 30_000);

test("A request on a running external service waits, and only its registered rebind moves it", async () => {
  await withStore((open) => {
    let store = open();
    seed(store, "opencode");
    const approval = todoFor("approval"),
      question = todoFor("question"),
      secret = todoFor("secret");
    store.services.todos.open(approval, callback("opencode", 1, { service }));
    store.services.todos.open(question, callback("opencode", 1, { service }));
    // The same round also holds a request its executor did not record on that service.
    store.services.todos.open(secret, callback("opencode", 1));
    store = open();
    expect(saved(store, secret)?.state).toEqual({ kind: "expired", reason: lostReason });
    // The two recorded requests are untouched, and nobody can answer them yet.
    for (const todo of [approval, question]) {
      expect(saved(store, todo)).toEqual(todo);
      expect(store.services.todos.isLive(todo)).toBe(false);
    }
    expect(
      store.services.todos
        .held(round.id)
        .map((row) => row.todo.id)
        .sort(),
    ).toEqual([approval.id, question.id].sort());
    expect(readRound(store.db, round.id)?.attempt.phase.kind).toBe("unobserved");

    const evidence = { requestId: "native-approval", service };
    const resumed = callback("opencode", 2, { service });
    const other = JSON.stringify(["instance", "http://127.0.0.1:4096/", 5151, "another-token"]);
    // Every one of these differs from what was recorded in exactly one respect.
    for (const [native, proof] of [
      [callback("opencode", 2, { service: other }), { ...evidence, service: other }],
      [callback("opencode", 2, { service: other }), evidence],
      [resumed, { ...evidence, requestId: "native-question" }],
      [callback("codex", 2, { service }), evidence],
      [{ ...resumed, instanceId: "another-instance" as typeof resumed.instanceId }, evidence],
      [{ ...resumed, attemptId: v.parse(AttemptIdSchema, "another-attempt") }, evidence],
      [callback("opencode", 1, { service }), evidence],
      [callback("opencode", 2), evidence],
    ] as const)
      expect(store.services.todos.rebind(approval.id, native, proof)).toBeNull();
    expect(saved(store, approval)).toEqual(approval);
    expect(store.services.todos.get(approval.id)?.binding.rebound).toBeUndefined();
    expect(store.services.todos.isLive(approval)).toBe(false);

    const handle = store.services.todos.rebind(approval.id, resumed, evidence);
    expect(handle).not.toBeNull();
    // The request itself is unchanged: same ID, same version, still open.
    expect(saved(store, approval)).toEqual(approval);
    expect(store.services.todos.get(approval.id)?.binding).toMatchObject({
      epoch: 2,
      service,
      rebound: { from: 1, to: 2, requestId: "native-approval", service },
    });
    expect(store.services.todos.isLive(approval)).toBe(true);
    expect(store.services.todos.held(round.id).map((row) => row.todo.id)).toEqual([question.id]);
    // A second rebind of the same request finds nothing waiting.
    expect(store.services.todos.rebind(approval.id, resumed, evidence)).toBeNull();

    // The registered epoch is the only one recognised. Any other epoch is refused as before.
    const later = v.parse(TodoRequestSchema, {
      ...approval,
      id: "todo-later",
      state: { kind: "open", route: { ...source, subject: "approval", requestId: "native-later" } },
    });
    expect(() => store.services.todos.open(later, callback("opencode", 3, { service }))).toThrow(
      "Unbound todo request",
    );
    expect(() => store.services.todos.open(later, callback("codex", 2, { service }))).toThrow(
      "Unbound todo request",
    );
    store.services.todos.open(later, callback("opencode", 2, { service }));
    expect(store.services.todos.isLive(later)).toBe(true);

    // What the recovery does not take back expires with the usual reason.
    store.services.todos.expireHeld(round.id);
    expect(saved(store, question)?.state).toEqual({ kind: "expired", reason: lostReason });
    expect(store.services.todos.held(round.id)).toEqual([]);
    expect(saved(store, approval)?.state.kind).toBe("open");

    // The rebound request is answered and closed through the handle of the resumed session.
    handle?.close(true);
    expect(saved(store, approval)?.state).toEqual({
      kind: "expired",
      reason: "native request resolved",
    });
  });
}, 30_000);

test("A recorded request whose round had no native root does not wait", async () => {
  await withStore((open) => {
    let store = open();
    const proof = { sessionId: source.sessionId, itemId: "item-1" };
    seed(
      store,
      "opencode",
      v.parse(
        v.custom<Round["attempt"]["phase"]>(() => true),
        {
          kind: "received",
          proof,
        },
      ),
    );
    const approval = todoFor("approval");
    store.services.todos.open(approval, callback("opencode", 1, { service }));
    store = open();
    expect(saved(store, approval)?.state).toEqual({ kind: "expired", reason: lostReason });
    expect(store.services.todos.held(round.id)).toEqual([]);
  });
}, 30_000);

test("A stopping environment leaves only a request on a running external service open", async () => {
  await withStore((open) => {
    const store = open();
    seed(store, "opencode");
    const kept = todoFor("approval"),
      ended = todoFor("question");
    const outliving = store.services.todos.open(kept, callback("opencode", 1, { service })),
      local = store.services.todos.open(ended, callback("opencode", 1));
    // A callback of this process cannot be detached. It ends the way it always has.
    expect(local.detach()).toBe(false);
    local.close();
    expect(saved(store, ended)?.state).toEqual({ kind: "expired", reason: lostReason });
    expect(outliving.detach()).toBe(true);
    expect(saved(store, kept)).toEqual(kept);
    expect(store.services.todos.isLive(kept)).toBe(false);
  });
}, 30_000);
