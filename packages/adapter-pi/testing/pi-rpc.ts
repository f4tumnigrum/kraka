import { writeFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import * as v from "valibot";
import {
  AttemptIdSchema,
  ExecutorInstanceIdSchema,
  DeliveryIdSchema,
  MessageIdSchema,
  type CapabilitySupport,
  type CapabilityId,
  type NativeSessionId,
} from "@kraka/protocol";
import { createPiAdapter } from "../src/adapter";
import { probePi } from "../src/discovery";
import type { PiLaunch } from "../src/launch";
import { Journal } from "../../../tools/fixtures/shared/journal";
import { removeFixtureState } from "../../../tools/fixtures/shared/replay-process";
export async function buildPiPeer(dir: string) {
  const exe = resolve(dir, process.platform === "win32" ? "pi-peer.exe" : "pi-peer");
  const p = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "pi-rpc-peer.ts"),
      "--outfile",
      exe,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [code, , err] = await Promise.all([
    p.exited,
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  if (code !== 0) throw Error(`Pi fixture build failed: ${err}`);
  return exe;
}
const signalSchema = v.looseObject({ event: v.string(), pid: v.number(), epoch: v.number() });
/** What the peer does at a held step once released: drop, repeat, cancel, or report an automatic run. */
export type PiPeerStep = {
  drop?: boolean;
  times?: number;
  cancelled?: boolean;
  automatic?: boolean;
};
/** The peer reports each step here. A held step waits for its release, which may carry a directive. */
export function piControl(hold?: string | readonly string[]) {
  const signals = new Journal<v.InferOutput<typeof signalSchema>>();
  // Each held event has a queue of gates: one release lets one occurrence through.
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<PiPeerStep>>[]>();
  const held = new Set(typeof hold === "string" ? [hold] : (hold ?? []));
  let open = false;
  const gate = (event: string, index: number) => {
    const queue = gates.get(event) ?? [];
    gates.set(event, queue);
    while (queue.length <= index) queue.push(Promise.withResolvers<PiPeerStep>());
    const found = queue[index];
    if (!found) throw Error("Missing fixture gate");
    return found;
  };
  const seen = new Map<string, number>(),
    released = new Map<string, number>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const msg = v.parse(signalSchema, await req.json());
      const index = seen.get(msg.event) ?? 0;
      seen.set(msg.event, index + 1);
      signals.push(msg);
      if (!held.has(msg.event) || open) return new Response(null, { status: 204 });
      return Response.json(await gate(msg.event, index).promise);
    },
  });
  /** Releases every held step, now and later, so a waiting peer can read the end of its input. */
  function drain() {
    open = true;
    for (const queue of gates.values()) for (const waiting of queue) waiting.resolve({});
  }
  return {
    url: server.url.href,
    signals,
    /** Lets the next held occurrence of an event through. Without a name, the first held event. */
    release(event?: string, step: PiPeerStep = {}) {
      const name = event ?? [...held][0];
      if (!name) return;
      const index = released.get(name) ?? 0;
      released.set(name, index + 1);
      gate(name, index).resolve(step);
    },
    drain,
    async close() {
      drain();
      await server.stop(true);
    },
  };
}
const turnMessage = (
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
  text: string,
) => ({ type: "message", id, parentId, message: { role, content: [{ type: "text", text }] } });
/** Two leaves written in turn. The main line ends at a3. x1 and x2 are a newer, abandoned side branch. */
export const piBranches = [
  turnMessage("u1", null, "user", "first question"),
  turnMessage("a1", "u1", "assistant", "first answer"),
  turnMessage("u2", "a1", "user", "second question"),
  turnMessage("x1", "a1", "user", "side question"),
  turnMessage("a2", "u2", "assistant", "second answer"),
  turnMessage("x2", "x1", "assistant", "side answer"),
  turnMessage("u3", "a2", "user", "third question"),
  turnMessage("a3", "u3", "assistant", "third answer"),
];
/** Writes a version 3 session file whose append order mixes the two branches. */
export function seedPiBranches(sessionDirectory: string, cwd: string) {
  const id = crypto.randomUUID();
  const file = join(sessionDirectory, `seed_${id}.jsonl`);
  writeFileSync(
    file,
    [{ type: "session", version: 3, id, cwd, timestamp: "2026-01-02T03:04:05.000Z" }, ...piBranches]
      .map((line) => JSON.stringify(line))
      .join("\n") + "\n",
  );
  return { id, file };
}
export async function piFixture(
  exe: string,
  hold?: string | readonly string[],
  options: { commandTimeout?: number; secondModel?: boolean; narrow?: boolean } = {},
) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "kraka-pi-test-")));
  const cwd = join(dir, "project"),
    accountDirectory = join(dir, "account"),
    sessionDirectory = join(dir, "sessions"),
    ledger = join(dir, "ledger");
  await Promise.all([cwd, accountDirectory, sessionDirectory].map((p) => mkdir(p)));
  const control = piControl(hold);
  const { signals } = control;
  const launch: PiLaunch = {
    executable: exe,
    cwd,
    env: {
      KRAKA_PI_CONTROL: control.url,
      KRAKA_PI_LEDGER: ledger,
      ...(options.secondModel && { KRAKA_PI_SECOND_MODEL: "1" }),
      ...(options.narrow && { KRAKA_PI_NARROW: "1" }),
    },
    accountDirectory,
    sessionDirectory,
    toolPolicy: "builtin",
    ...(options.commandTimeout !== undefined && { commandTimeout: options.commandTimeout }),
  };
  const permission = { selected: "ask", ceiling: "edits" } as const;
  const instance = {
    family: "pi" as const,
    instanceId: v.parse(ExecutorInstanceIdSchema, "fixture-pi"),
  };
  const probe = await probePi(launch, permission);
  const adapter = createPiAdapter(instance, launch, probe);
  const sessions = new Set<
    Extract<Awaited<ReturnType<typeof adapter.open>>, { kind: "ok" }>["value"]
  >();
  const permit = <C extends CapabilityId>(capability: C) => {
    const support: CapabilitySupport = probe.declaration.matrix[capability];
    if (support.kind === "unsupported") throw Error(`Pi did not advertise ${capability}`);
    return { ...instance, capability, capabilityVersion: probe.declaration.version, support };
  };
  const rows = async () =>
    (await readFile(ledger, "utf8"))
      .trimEnd()
      .split("\n")
      .map((s) => v.parse(signalSchema, JSON.parse(s)));
  return {
    dir,
    launch,
    permission,
    probe,
    adapter,
    permit,
    rows,
    release: control.release,
    signals,
    cwd,
    sessionDirectory,
    instance,
    async open(
      resume: NativeSessionId | null = null,
      model: { id: string; options: Record<string, string> } = {
        id: "sample-provider/sample-chat",
        options: {},
      },
    ) {
      const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
      const opened = await adapter.open({
        instance,
        attemptId,
        resume,
        setup: {
          workingDirectory: cwd,
          additionalDirectories: [],
          environment: {},
          model,
          permission,
        },
      });
      if (opened.kind !== "ok") throw Error(JSON.stringify(opened));
      const session = opened.value;
      sessions.add(session);
      return {
        session,
        attemptId,
        events: adapter.events(session, null)[Symbol.asyncIterator](),
        async prompt(text: string, target = attemptId) {
          return adapter.invoke(session, permit("submitTextInput"), {
            kind: "deliverInput",
            capability: "submitTextInput",
            attemptId: target,
            deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
            input: {
              text,
              id: v.parse(MessageIdSchema, crypto.randomUUID()),
              attachments: [],
              references: [],
            },
          });
        },
      };
    },
    wait: (event: string, epoch: number, since = 0) =>
      signals.until((s) => s.event === event && s.epoch === epoch, since, 8000),
    async close() {
      control.drain();
      try {
        await Promise.all(Array.from(sessions, (s) => adapter.close(s, "shutdown")));
      } finally {
        await control.close();
        await removeFixtureState(dir);
      }
    },
  };
}
