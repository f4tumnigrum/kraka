import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { acceptFirstInput, openStore, openWriter, registerProject } from "@kraka/environment";
import {
  CommandIdSchema,
  HostInstanceIdSchema,
  PROTOCOL_FEATURES,
  type CommandReceipt,
} from "@kraka/protocol";
import { listenBrowserDaemon } from "../connection/browser-daemon";
import { controlSession } from "../../testing/control-session";
import { deviceSocket, localOwnerState, ownerAccess } from "../../testing/local-writer";

// What a device gets for the same request on the two sockets an identity port serves: the port's
// own control session, and a thread socket the port hands to the writer. Two hosts open an
// identity port, the foreground host and the browser daemon, and each wraps the control session's
// requests its own way. Recorded before the wrappers become a source of the registry.

const limit = 120_000;
const entry = join(import.meta.dir, "../index.ts");
const commandId = () => v.parse(CommandIdSchema, crypto.randomUUID());

/**
 * A state directory with an owner device, and in its store one project and one thread that the
 * access store has not heard of: what a host finds when the store was written by a writer that
 * never asked the access store about them.
 */
async function seededState() {
  const state = localOwnerState();
  const access = await ownerAccess(state.directory, state.privateKey);
  const lock = await openWriter(
    state.directory,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  try {
    const actor = {
      id: access.owner.id,
      environmentId: access.host.identity.id,
      allows: () => true,
    };
    const root = join(state.directory, "seeded");
    mkdirSync(root);
    const project = registerProject({
      transaction: store,
      environmentId: actor.environmentId,
      actor,
      realPath: root,
      commandId: commandId(),
    });
    if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
      throw Error("Missing project");
    const projectId = project.result.project.id;
    const started = acceptFirstInput({
      transaction: store,
      verifiedActor: actor,
      commandId: commandId(),
      threadStart: {
        projectId,
        worktreeId: null,
        content: { text: "first", references: [], attachments: [] },
      },
    });
    if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
      throw Error("Missing thread");
    const spare = join(state.directory, "spare");
    mkdirSync(spare);
    return { ...state, projectId, threadId: started.result.threadId, spare };
  } finally {
    store.db.close(true);
    lock.close();
    access.host.close();
  }
}
type Seeded = Awaited<ReturnType<typeof seededState>>;
type Host = { origin: string; close(): Promise<void> };

/** A foreground host started the way the desktop starts it. */
async function foregroundHost(directory: string): Promise<Host> {
  const child = Bun.spawn([process.execPath, entry, "desktop-start", "--state-dir", directory], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const errors = new Response(child.stderr).text();
  const decoder = new TextDecoder();
  let printed = "";
  const expired = setTimeout(() => child.kill(), limit - 10_000);
  for await (const chunk of child.stdout) {
    printed += decoder.decode(chunk, { stream: true });
    if (printed.includes('"kind":"ready"')) break;
  }
  const ready = printed.split("\n").find((line) => line.includes('"kind":"ready"'));
  if (!ready) {
    clearTimeout(expired);
    throw Error(`The foreground host ended before it was ready: ${await errors}`);
  }
  const endpoint: string = JSON.parse(ready).publication.endpoint;
  return {
    origin: new URL(endpoint.replace(/^ws/, "http")).origin,
    async close() {
      clearTimeout(expired);
      child.stdin.write("stop-owned\n");
      await child.stdin.end();
      await child.exited;
    },
  };
}
async function browserDaemon(directory: string): Promise<Host> {
  const daemon = await listenBrowserDaemon(directory, { host: "127.0.0.1", port: 0 });
  return { origin: daemon.ready.origin, close: daemon.shutdown };
}

const registration = {
  expectedVersion: null,
  registration: {
    family: "replay",
    instanceId: "primary",
    enabled: true,
    displayName: "Primary",
    driver: {
      executable: null,
      endpoint: null,
      historyRoot: null,
      configurationRoot: null,
      variables: {},
    },
    credential: null,
    model: { id: "model-a", options: {} },
    permission: { ceiling: "open", selected: "edits" },
  },
};
const firstInput = (projectId: string) => ({
  projectId,
  worktreeId: null,
  content: { text: "start", references: [], attachments: [] },
});
/**
 * The requests, in the order they are sent. Each is sent on a session of its own, because the
 * control session closes the socket where a thread socket answers. A step named `repeat` sends
 * the request of an earlier step again under the same command ID.
 */
const steps = [
  ["rename unknown", "thread.rename", () => ({ threadId: crypto.randomUUID(), title: "t" })],
  ["rename", "thread.rename", (s: Seeded) => ({ threadId: s.threadId, title: "renamed" })],
  ["rename again", "repeat", "rename"],
  ["start in seeded project", "thread.start", (s: Seeded) => firstInput(s.projectId)],
  ["register", "project.register", (s: Seeded) => ({ realPath: s.spare })],
  ["start in new project", "thread.start", (_: Seeded, made: string) => firstInput(made)],
  ["configure", "executor.configure", () => registration],
  [
    "refresh",
    "executor.refresh",
    (_: Seeded, made: string) => ({ projectId: made, instanceId: "primary" }),
  ],
  ["repository source", "project.repositorySource", (s: Seeded) => ({ projectId: s.projectId })],
  [
    "repository source of new project",
    "project.repositorySource",
    (_: Seeded, made: string) => ({ projectId: made }),
  ],
  // A host no one is signed in to, so the answer does not depend on this machine's accounts.
  ["forge account", "forge.account", () => ({ host: "forge.invalid" })],
  ["upgrade", "environment.upgrade", () => ({ targetVersion: "9.9.9" })],
  // The access store is made to say the seeded thread belongs to the new project.
  ["rename after conflict", "repeat", "rename"],
  [
    "rename anew after conflict",
    "thread.rename",
    (s: Seeded) => ({ threadId: s.threadId, title: "once more" }),
  ],
] as const;
type Step = (typeof steps)[number][0];

const summary = (answer: CommandReceipt | { kind: "closed"; code: number }) =>
  answer.kind === "closed"
    ? `closed ${answer.code}`
    : answer.kind === "accepted"
      ? `accepted ${answer.result.kind}`
      : answer.kind === "rejected"
        ? `rejected ${answer.failure.kind}`
        : answer.kind;

/** Sends every step to one host over one kind of socket. Gives each step's answer and what the access store then holds. */
async function record(start: (directory: string) => Promise<Host>, socket: "control" | "thread") {
  const state = await seededState();
  const host = await start(state.directory).catch((error) => {
    rmSync(state.directory, { recursive: true, force: true });
    throw error;
  });
  const access = new Database(join(state.directory, "access.sqlite"));
  try {
    const sent = new Map<string, { method: string; payload: unknown; commandId: string }>();
    let made = "";
    const names = () =>
      new Map([
        [state.projectId, "seeded project"],
        [state.threadId, "seeded thread"],
        [made, "new project"],
      ]);
    const result: Partial<Record<Step, string>> = {};
    for (const step of steps) {
      const [name, method] = step;
      if (name === "rename after conflict")
        access.run("UPDATE objects SET parent=? WHERE kind='thread' AND id=?", [
          made,
          state.threadId,
        ]);
      const request =
        method === "repeat"
          ? sent.get(step[2])
          : { method, payload: step[2](state, made), commandId: crypto.randomUUID() };
      if (!request) throw Error(`Nothing to repeat for ${name}`);
      sent.set(name, request);
      const session =
        socket === "control"
          ? await controlSession(host.origin, state.privateKey)
          : await deviceSocket(
              host.origin,
              state.privateKey,
              3,
              PROTOCOL_FEATURES,
              "kraka.thread.v1",
            );
      try {
        const answer = await session.send(request.method, request.payload, request.commandId);
        if (answer.kind === "accepted" && answer.result.kind === "projectRegistered")
          made = answer.result.project.id;
        const held = access
          .query<{ kind: string; id: string }, []>("SELECT kind,id FROM objects ORDER BY kind,id")
          .all()
          .map((row) => names().get(row.id) ?? row.kind)
          .filter((held) => held !== "environment")
          .sort();
        result[name] = `${summary(answer)}; access holds ${held.join(", ") || "nothing"}`;
      } finally {
        session.close();
      }
    }
    return result;
  } finally {
    access.close(true);
    await host.close();
    rmSync(state.directory, { recursive: true, force: true });
  }
}

test(
  "the foreground host's identity port, by socket",
  async () => {
    expect({
      control: await record(foregroundHost, "control"),
      thread: await record(foregroundHost, "thread"),
    }).toEqual({
      // It hands seven methods on. `thread.rename` is not one of them, and neither is
      // `environment.upgrade` outside a service. A question about a project the access store
      // has no row for is an error of the program here, and the socket closes.
      control: {
        "rename unknown": "rejected unsupported; access holds nothing",
        rename: "rejected unsupported; access holds nothing",
        "rename again": "rejected unsupported; access holds nothing",
        "start in seeded project": "closed 1011; access holds nothing",
        register: "accepted projectRegistered; access holds new project",
        "start in new project": "rejected unsupported; access holds new project",
        configure: "rejected unsupported; access holds new project",
        refresh: "rejected notFound; access holds new project",
        "repository source": "closed 1011; access holds new project",
        "repository source of new project": "accepted repositorySource; access holds new project",
        "forge account": "accepted forgeAccount; access holds new project",
        upgrade: "rejected unsupported; access holds new project",
        "rename after conflict": "rejected unsupported; access holds new project",
        "rename anew after conflict": "rejected unsupported; access holds new project",
      },
      thread: {
        "rename unknown": "rejected missingPermission; access holds nothing",
        rename: "accepted threadRenamed; access holds seeded project, seeded thread",
        "rename again": "accepted threadRenamed; access holds seeded project, seeded thread",
        "start in seeded project":
          "rejected unsupported; access holds seeded project, seeded thread",
        register: "accepted projectRegistered; access holds seeded project, seeded thread",
        "start in new project":
          "rejected unsupported; access holds new project, seeded project, seeded thread",
        configure: "rejected unsupported; access holds new project, seeded project, seeded thread",
        refresh: "rejected notFound; access holds new project, seeded project, seeded thread",
        "repository source":
          "accepted repositorySource; access holds new project, seeded project, seeded thread",
        "repository source of new project":
          "accepted repositorySource; access holds new project, seeded project, seeded thread",
        "forge account":
          "accepted forgeAccount; access holds new project, seeded project, seeded thread",
        upgrade: "rejected unsupported; access holds new project, seeded project, seeded thread",
        "rename after conflict":
          "rejected missingPermission; access holds new project, seeded project, seeded thread",
        "rename anew after conflict":
          "rejected missingPermission; access holds new project, seeded project, seeded thread",
      },
    });
  },
  limit,
);

test(
  "the browser daemon's identity port, by socket",
  async () => {
    expect({
      control: await record(browserDaemon, "control"),
      thread: await record(browserDaemon, "thread"),
    }).toEqual({
      // It hands four methods on: the two forge reads, `project.register` and `thread.rename`.
      // Before a rename it has the access store take the thread in, and closes the socket when
      // the access store places the thread in another project.
      control: {
        "rename unknown": "closed 1011; access holds nothing",
        rename: "accepted threadRenamed; access holds seeded project, seeded thread",
        "rename again": "accepted threadRenamed; access holds seeded project, seeded thread",
        "start in seeded project":
          "rejected unsupported; access holds seeded project, seeded thread",
        register:
          "accepted projectRegistered; access holds new project, seeded project, seeded thread",
        "start in new project":
          "rejected unsupported; access holds new project, seeded project, seeded thread",
        configure: "rejected unsupported; access holds new project, seeded project, seeded thread",
        refresh: "rejected unsupported; access holds new project, seeded project, seeded thread",
        "repository source":
          "accepted repositorySource; access holds new project, seeded project, seeded thread",
        "repository source of new project":
          "accepted repositorySource; access holds new project, seeded project, seeded thread",
        "forge account":
          "accepted forgeAccount; access holds new project, seeded project, seeded thread",
        upgrade: "rejected unsupported; access holds new project, seeded project, seeded thread",
        "rename after conflict":
          "closed 1011; access holds new project, seeded project, seeded thread",
        "rename anew after conflict":
          "closed 1011; access holds new project, seeded project, seeded thread",
      },
      thread: {
        "rename unknown": "rejected missingPermission; access holds nothing",
        rename: "accepted threadRenamed; access holds seeded project, seeded thread",
        "rename again": "accepted threadRenamed; access holds seeded project, seeded thread",
        "start in seeded project":
          "rejected unsupported; access holds seeded project, seeded thread",
        register: "accepted projectRegistered; access holds seeded project, seeded thread",
        "start in new project":
          "rejected unsupported; access holds new project, seeded project, seeded thread",
        configure: "rejected unsupported; access holds new project, seeded project, seeded thread",
        refresh: "rejected notFound; access holds new project, seeded project, seeded thread",
        "repository source":
          "accepted repositorySource; access holds new project, seeded project, seeded thread",
        "repository source of new project":
          "accepted repositorySource; access holds new project, seeded project, seeded thread",
        "forge account":
          "accepted forgeAccount; access holds new project, seeded project, seeded thread",
        upgrade: "rejected unsupported; access holds new project, seeded project, seeded thread",
        "rename after conflict":
          "rejected missingPermission; access holds new project, seeded project, seeded thread",
        "rename anew after conflict":
          "rejected missingPermission; access holds new project, seeded project, seeded thread",
      },
    });
  },
  limit,
);
