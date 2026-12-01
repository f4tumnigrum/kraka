import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { Readable } from "node:stream";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as v from "valibot";
import {
  acceptFirstInput,
  openStore,
  openWriter,
  registerProject,
  writerStart,
} from "@kraka/environment";
import {
  HostInstanceIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  TerminalAddressSchema,
  TerminalGridSchema,
  TerminalSessionSchema,
  CommandReceiptSchema,
  type TerminalSession,
  type ThreadId,
} from "@kraka/protocol";
import { connectGitClient } from "@kraka/cli-client";
import { ownedDirectory } from "@kraka/client-runtime/private-directory";
import { browserAssets } from "@kraka/daemon/testing";
import { standInEntries } from "@kraka/daemon/testing";
import { startPairedProject } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import {
  installedDirectory,
  pairingRecord,
  startInstalled,
  ownerPrompt,
} from "../common/installed";
import { accepted } from "../common/writer-fixture";
import { Journal } from "../shared/journal";
import { within, terminate } from "../shared/replay-process";
import { sampleRequest } from "../replay/replay-launch";
import type { TerminalUpdate } from "@kraka/client-runtime";
const eventSchema = v.object({
  kind: v.string(),
  session: v.optional(TerminalSessionSchema),
  previous: v.optional(TerminalSessionSchema),
  current: v.optional(TerminalSessionSchema),
  bytes: v.optional(v.string()),
  through: v.optional(v.string()),
  pid: v.optional(v.number()),
  startedAt: v.optional(v.number()),
  cwd: v.optional(v.string()),
  launches: v.optional(v.number()),
  writes: v.optional(v.number()),
  // Shared-terminal evidence: a settled writer operation, the child's grid and the lines it read.
  commandId: v.optional(v.nullable(v.string())),
  address: v.optional(TerminalAddressSchema),
  resizes: v.optional(v.number()),
  grid: v.optional(TerminalGridSchema),
  cols: v.optional(v.number()),
  rows: v.optional(v.number()),
  text: v.optional(v.string()),
  lines: v.optional(v.array(v.string())),
});
type Event = v.InferOutput<typeof eventSchema>;
export function git(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd });
  if (r.exitCode !== 0) throw Error(r.stderr.toString());
  return r.stdout.toString().trim();
}
export async function terminalBuild(dir: string) {
  const bin = join(dir, process.platform === "win32" ? "kraka.exe" : "kraka");
  const result = await Bun.build({
    entrypoints: [standInEntries.terminal],
    compile: { outfile: bin },
    define: {
      KRAKA_BROWSER_JS: JSON.stringify(await browserAssets()),
      KRAKA_RELEASE_VERSION: JSON.stringify("0.1.0"),
    },
  });
  if (!result.success) throw new AggregateError(result.logs);
  return bin;
}
export async function terminalSite(dir: string, bin: string, origin: string) {
  const site = await installedDirectory(dir, bin);
  git(dir, "clone", origin, site.cwd);
  const parent = await ownedDirectory(join(dir, "private"));
  let threadId: ThreadId | undefined;
  const pair = await startPairedProject({
    stateDir: parent,
    requests: [["thread.view", "term.view"]],
    async projectId(state) {
      const lock = await openWriter(
        await ownedDirectory(join(state, "host")),
        v.parse(HostInstanceIdSchema, crypto.randomUUID()),
        performance.now() + 10000,
      );
      if (lock.kind !== "writer") throw Error("Fixture writer unavailable");
      try {
        const store = openStore(lock.lease);
        try {
          const environmentId = lock.lease.environmentId;
          const actor = {
            id: v.parse(PrincipalIdSchema, "fixture"),
            environmentId,
            allows: () => true,
          };
          const p = accepted(
            registerProject({
              environmentId,
              actor,
              transaction: store,
              realPath: await realpath(site.cwd),
              commandId: commandId(),
            }),
            "projectRegistered",
          ).project;
          const result = acceptFirstInput({
            verifiedActor: actor,
            transaction: store,
            commandId: commandId(),
            threadStart: { projectId: p.id, worktreeId: null, content: sampleRequest.input },
          });
          if (result.kind !== "accepted" || !("threadId" in result.result))
            throw Error("Missing fixture thread");
          threadId = v.parse(ThreadIdSchema, result.result.threadId);
          return p.id;
        } finally {
          store.db.close(true);
        }
      } finally {
        lock.close();
      }
    },
  });
  const thread = v.parse(ThreadIdSchema, threadId);
  const windows = process.platform === "win32" ? await import("../common/terminal-exit") : null;
  const exits = new Set<() => void>();
  let producerEnded: Promise<void> | undefined;
  const sockets = new Set<Socket>();
  const events = new Journal<Event>();
  const bridgeDir = await mkdtemp(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "kt-"));
  const pipe =
    process.platform === "win32"
      ? "\\\\.\\pipe\\kraka-" + crypto.randomUUID()
      : join(bridgeDir, "control");
  let observer: Socket | undefined, producer: Socket | undefined;
  const bridge = createServer((socket) => {
    sockets.add(socket);
    const reader = createInterface({ input: socket });
    reader.on("line", (line) => {
      const e = v.parse(eventSchema, JSON.parse(line));
      if (e.kind === "observer") observer = socket;
      if (e.kind === "opened" && e.session?.kind === "running" && windows)
        exits.add(windows.observeExit(e.session.process.pid));
      if (e.kind === "producer") {
        producer = socket;
        producerEnded = new Promise<void>((resolve) => socket.once("close", () => resolve()));
        if (windows && e.pid) exits.add(windows.observeExit(e.pid));
      }
      events.push(e);
    });
    socket.on("close", () => {
      sockets.delete(socket);
      reader.close();
    });
    socket.on("error", () => {});
  });
  const listening = Promise.withResolvers<void>();
  bridge.once("error", listening.reject);
  bridge.listen(pipe, listening.resolve);
  await listening.promise;
  const clientDir = join(pair.stateDir, "owner");
  const home = join(dir, "shell-home");
  await mkdir(home);
  const env = {
    ...site.env,
    HOME: home,
    ZDOTDIR: home,
    HISTFILE: join(home, "history"),
    KRAKA_CLIENT_DIR: clientDir,
    KRAKA_FIXTURE_PIPE: pipe,
  };
  const installed = { ...site, state: join(pair.stateDir, "host"), client: clientDir, env };
  let daemon: ReturnType<typeof startInstalled> | undefined;
  let invitation: v.InferOutput<typeof pairingRecord> | undefined;
  let childIdentity: { pid: number; startedAt: number } | undefined;
  const clients = new Set<Awaited<ReturnType<typeof connectGitClient>>>();
  async function start(first: boolean) {
    daemon = startInstalled(installed, "--print-pairing");
    const ready = await daemon.ready();
    if (ready.environmentId !== pair.identity.id) throw Error("Wrong published identity");
    invitation = await daemon.next(pairingRecord);
    if (invitation.environmentId !== ready.environmentId) throw Error("Wrong invitation");
    if (first) {
      const prompt = await daemon.next(ownerPrompt);
      if (prompt.deviceId !== pair.owner.device.deviceId) throw Error("Foreign owner prompt");
      await daemon.input("register " + prompt.confirmationCode);
      await daemon.next(v.object({ kind: v.literal("owner.registered") }));
    }
    return ready;
  }
  async function closeClients() {
    for (const c of clients) c.close();
    await Promise.all([...clients].map((c) => c.disconnected));
    clients.clear();
  }
  async function close() {
    await closeClients();
    if (producer && !producer.destroyed) producer.write("finish\n");
    if (daemon && observer && !observer.destroyed) {
      observer.write("stop\n");
      try {
        await within(daemon.child.exited, 8000, "Terminal daemon shutdown");
      } finally {
        await daemon.close();
      }
    } else await daemon?.close();
    if (producerEnded) await within(producerEnded, 4000, "Producer connection exit");
    for (const wait of exits) wait();
    if (childIdentity) await verifyGone(childIdentity);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((r) => bridge.close(() => r()));
    await rm(bridgeDir, { recursive: true, force: true });
    await pair.close();
  }
  try {
    pair.owner.close();
    for (const c of pair.clients) c.close();
    await pair.host.stop();
    let ready = await start(true);
    return {
      thread,
      site: installed,
      events,
      identity: pair.identity,
      owner: pair.owner,
      get publication() {
        return ready;
      },
      /** The running daemon, for records it prints and lines its host types. */
      get daemon() {
        if (!daemon) throw Error("Missing daemon");
        return daemon;
      },
      get invitation() {
        return invitation;
      },
      /** Ask the producer inside the PTY for a private observation. */
      ask(line: string) {
        if (!producer) throw Error("No producer");
        producer.write(line + "\n");
      },
      close,
      async cli(...args: string[]) {
        const p = Bun.spawn([bin, "terminal", ...args, "--state-dir", installed.state], {
          env,
          cwd: site.cwd,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [code, out, err] = await Promise.all([
          p.exited,
          new Response(p.stdout).text(),
          new Response(p.stderr).text(),
        ]);
        if (!out.trim()) throw Error("Terminal CLI failed (" + code + "): " + err);
        return v.parse(CommandReceiptSchema, JSON.parse(out.trim()));
      },
      async cliViewer(session: TerminalSession) {
        const child = Bun.spawn(
          [
            bin,
            "terminal",
            "attach",
            "--state-dir",
            installed.state,
            "--thread",
            thread,
            "--terminal",
            session.terminalId,
            "--generation",
            session.generation,
            "--after",
            "0",
          ],
          { env, cwd: site.cwd, stdout: "pipe", stderr: "pipe" },
        );
        const err = new Response(child.stderr).text();
        const reader = createInterface({ input: Readable.fromWeb(child.stdout) });
        const seen = new Journal<unknown>();
        reader.on("line", (line) => seen.push(JSON.parse(line)));
        const ended = child.exited.then(async (code) => {
          reader.close();
          if (code !== 0) throw Error("Terminal attach failed: " + (await err));
        });
        const bound = v.object({
          kind: v.literal("accepted"),
          result: v.object({ kind: v.literal("subscriptionOpened"), subscriptionId: v.string() }),
        });
        try {
          const first = await Promise.race([
            seen.until((r) => v.is(bound, r)),
            ended.then(() => {
              throw Error("Terminal exited before attach");
            }),
          ]);
          const { subscriptionId } = v.parse(bound, first).result;
          await seen.until((r) => v.is(v.object({ kind: v.literal("terminal.snapshot") }), r));
          return {
            async detach() {
              const command = Bun.spawn(
                [bin, "terminal", "detach", "--subscription", subscriptionId],
                { cwd: site.cwd, env, stdout: "pipe", stderr: "pipe" },
              );
              const [status, out, errors] = await Promise.all([
                command.exited,
                new Response(command.stdout).text(),
                new Response(command.stderr).text(),
              ]);
              if (status !== 0 || JSON.parse(out).subscriptionId !== subscriptionId)
                throw Error("Terminal detach failed: " + errors);
              await within(ended, 5000, "Owning attach exit");
            },
            async close() {
              await terminate(child);
              await err;
            },
          };
        } catch (error) {
          await terminate(child);
          await err;
          throw error;
        }
      },
      async viewer(onUpdate: (u: TerminalUpdate) => void) {
        const phone = pair.clients[0]!;
        const c = await connectGitClient(
          ready.endpoint,
          {
            identity: pair.identity,
            principal: phone.principal,
            signer: { kind: "device", deviceId: phone.device.deviceId, keyId: phone.device.keyId },
            sign: phone.device.sign,
          },
          () => {},
          false,
          onUpdate,
        );
        clients.add(c);
        return c;
      },
      async produce(id: string, mode?: "shared") {
        const connected = events.until((e) => e.kind === "producer");
        if (!observer) throw Error("Missing private observer");
        observer.write(id + (mode ? " " + mode : "") + "\n");
        const e = await connected;
        if (!e.pid || !e.startedAt) throw Error("Missing producer identity");
        childIdentity = { pid: e.pid, startedAt: e.startedAt };
        return e;
      },
      async write(text: string, expected = text) {
        const since = events.items.length;
        if (!producer) throw Error("No producer");
        producer.write(text + "\n");
        let collected = Buffer.alloc(0),
          next = since;
        for (;;) {
          const e = await events.until((e) => e.kind === "headCommitted", next);
          next = events.items.indexOf(e, next) + 1;
          collected = Buffer.concat([collected, Buffer.from(e.bytes ?? "", "base64")]);
          if (collected.includes(expected)) return e;
        }
      },
      async restart() {
        await closeClients();
        if (!daemon) throw Error("Missing daemon");
        daemon.child.kill("SIGKILL");
        await daemon.child.exited;
        await daemon.close();
        ready = await start(false);
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
export async function verifyGone(p: { pid: number; startedAt: number }) {
  try {
    process.kill(p.pid, 0);
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ESRCH") return;
    throw e;
  }
  if ((await writerStart(p.pid)) === p.startedAt)
    throw Error("Old process still present: " + p.pid);
}
