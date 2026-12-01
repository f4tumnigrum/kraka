import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as v from "valibot";
import {
  openStore,
  openWriter,
  readInstancePublication,
  registerProject,
  writerStart,
} from "@kraka/environment";
import {
  AttemptIdSchema,
  CommandIdSchema,
  CommandReceiptSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  TerminalSessionSchema,
  type AttemptId,
  SubscriptionIdSchema,
  type CommandId,
  type PermissionItem,
  type PreviewAddress,
  type PreviewTabSnapshot,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import { connectGitClient, ownedDirectory } from "@kraka/cli-client";
import type { PortObservationUpdate, PreviewUpdate } from "@kraka/client-runtime";
import { connectCommands } from "@kraka/cli-client";
import { browserAssets } from "../../packages/daemon/src/connection/browser-listener";
import { executorPublicKey } from "../../packages/daemon/src/executor/executor-tool-host";
import { PREVIEW_BROWSER_SHUTDOWN_MS } from "../../packages/daemon/src/preview/preview-host";
import { accepted } from "./first-send";
import { installedDirectory, ownerPrompt, pairingRecord, startInstalled } from "./installed";
import { git } from "./isolated-start";
import { commandId, connectDevice, startPairedProject } from "./paired-project";
import { terminate, within, removeFixtureState } from "./replay-process";
import { Journal } from "./route-network";
import { verifyGone } from "./terminal-live";

const fixtureEvent = v.object({
  kind: v.string(),
  event: v.optional(v.string()),
  role: v.optional(v.string()),
  marker: v.optional(v.string()),
  attempt: v.optional(v.string()),
  port: v.optional(v.number()),
  pid: v.optional(v.number()),
  count: v.optional(v.number()),
  path: v.optional(v.nullable(v.string())),
  instance: v.optional(v.nullable(v.string())),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  cookie: v.optional(v.nullable(v.string())),
  color: v.optional(v.nullable(v.string())),
  session: v.optional(TerminalSessionSchema),
  tools: v.optional(v.unknown()),
  /** What the actions page or the loading host reported, read by the case that asked for it. */
  detail: v.optional(v.unknown()),
});
export type PreviewFixtureEvent = v.InferOutput<typeof fixtureEvent>;
const peerEvent = v.object({
  event: v.string(),
  attempt: v.optional(v.string()),
  id: v.optional(v.string()),
  receipt: v.optional(CommandReceiptSchema),
  reason: v.optional(v.string()),
});
/** Every wait names what it is waiting for and outlasts a slow runner's process start. */
const observationMs = 30_000;

/** Compile the product commands with the fixture entry and the fixture executor family. */
export async function previewBuild(dir: string) {
  const bin = join(dir, process.platform === "win32" ? "kraka.exe" : "kraka");
  const registry = join(import.meta.dir, "../../packages/daemon/testing/preview-registry.ts");
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "../../packages/daemon/testing/preview-entry.ts")],
    compile: { outfile: bin },
    define: {
      KRAKA_BROWSER_JS: JSON.stringify(await browserAssets()),
      KRAKA_RELEASE_VERSION: JSON.stringify("0.1.0"),
    },
    plugins: [
      {
        name: "preview-fixture-families",
        setup(build) {
          // The fixture registry re-exports the real one, so its own import must pass through.
          build.onResolve({ filter: /executor-families\/registry$/ }, (args) =>
            args.importer
              .replaceAll("\\", "/")
              .endsWith("/packages/daemon/testing/preview-registry.ts")
              ? undefined
              : { path: registry },
          );
        },
      },
    ],
  });
  if (!result.success) throw new AggregateError(result.logs);
  return bin;
}

type Credentials = Parameters<typeof connectGitClient>[1];
export type PreviewDevice = Awaited<ReturnType<typeof openDevice>>;
async function openDevice(endpoint: string, credentials: Credentials) {
  const previews = new Journal<PreviewUpdate>();
  const ports = new Journal<PortObservationUpdate>();
  const client = await connectGitClient(
    endpoint,
    credentials,
    () => {},
    false,
    undefined,
    (update) => previews.push(update),
    (update) => ports.push(update),
  );
  return {
    deviceId: credentials.signer.kind === "device" ? credentials.signer.deviceId : null,
    connectionId: client.connectionId,
    previews,
    ports,
    request: client.request,
    /**
     * The environment numbers its streams in order, so a subscription names the next one.
     * A receipt or notice that takes that number first makes the environment refuse, and the
     * device asks again with the number it then knows.
     */
    async watch(address: PreviewAddress) {
      for (let tries = 0; tries < 5; tries++) {
        const subscriptionId = v.parse(SubscriptionIdSchema, crypto.randomUUID());
        const streamId = client.nextStreamId();
        const receipt = await client.request("preview.watch", {
          address,
          subscriptionId,
          streamId,
        });
        if (receipt.kind === "accepted") return { subscriptionId, streamId };
        if (receipt.kind !== "rejected" || receipt.failure.kind !== "invalidState")
          throw Error("Preview watch refused: " + JSON.stringify(receipt));
      }
      throw Error("Preview watch found no free stream number");
    },
    /**
     * Wait for the tab to report a state, reading every state this device was sent.
     * `withinMs` is how long the product itself may take before that state exists; the
     * observation margin is added to it. A tab whose host has left it cannot report a
     * navigation any more, so that ends the wait at once and says so.
     */
    async state(
      address: PreviewAddress,
      match: (snapshot: PreviewTabSnapshot) => boolean,
      withinMs = 0,
    ) {
      const update = await previews
        .until(
          (item) =>
            item.kind === "state" &&
            item.snapshot.address.tabId === address.tabId &&
            (match(item.snapshot) || item.snapshot.availability !== "available"),
          0,
          withinMs + observationMs,
        )
        .catch((cause) => {
          const last = previews.items.filter((item) => item.kind === "state").at(-1);
          throw Error("Missing preview state; last " + JSON.stringify(last), { cause });
        });
      if (update.kind !== "state") throw Error("Expected a preview state");
      if (!match(update.snapshot))
        throw Error(
          `The tab became ${update.snapshot.availability} before the awaited state: ` +
            JSON.stringify(update.snapshot),
        );
      return update.snapshot;
    },
    /** Every state of the tab this device has been sent so far, oldest first. */
    states(address: PreviewAddress) {
      return previews.items.flatMap((item) =>
        item.kind === "state" && item.snapshot.address.tabId === address.tabId
          ? [item.snapshot]
          : [],
      );
    },
    async close() {
      client.close();
      await client.disconnected;
    },
  };
}

/**
 * One fresh installed environment: the compiled daemon, an owner and two separately paired devices,
 * and one thread whose executor attempt holds a real tool grant.
 */
export async function startPreviewSite({
  dir,
  bin,
  daemon: mode = { kind: "foreground" },
}: {
  dir: string;
  bin: string;
  daemon?:
    | { kind: "foreground" }
    | {
        kind: "browser";
        listen: string;
        port: number;
        certificate: string;
        privateKey: string;
        publicOrigin: string;
        /** Where this process dials the listener when the public name does not resolve here. */
        connect?: string;
      };
}) {
  const site = await installedDirectory(dir, bin);
  // The routed container carries an older Git than the native runners, so this seeds without
  // the version gate of the checkout fixtures. Bytes are never compared, but keep them as written.
  const repository = { path: join(await realpath(dir), "workspace") };
  git(dir, "init", "-b", "main", repository.path);
  git(repository.path, "config", "core.autocrlf", "false");
  await writeFile(join(repository.path, "version.txt"), "first\n");
  git(repository.path, "add", "version.txt");
  git(repository.path, "commit", "-m", "first");
  const parent = await ownedDirectory(join(dir, "private"));
  const requests: PermissionItem[][] = [["thread.view"], ["thread.view", "workspace.change"]];
  const pair = await startPairedProject({
    stateDir: parent,
    requests,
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
          return accepted(
            registerProject({
              environmentId,
              actor: {
                id: v.parse(PrincipalIdSchema, "fixture"),
                environmentId,
                allows: () => true,
              },
              transaction: store,
              realPath: await realpath(repository.path),
              commandId: commandId(),
            }),
            "projectRegistered",
          ).project.id;
        } finally {
          store.db.close(true);
        }
      } finally {
        lock.close();
      }
    },
  });
  const windows = process.platform === "win32" ? await import("./terminal-exit") : null;
  const exits = new Set<() => void>();
  const children: { pid: number; startedAt: number }[] = [];
  const events = new Journal<PreviewFixtureEvent>();
  const sockets = new Set<Socket>();
  const links = new Map<string, Socket>();
  const bridgeDir = await mkdtemp(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "kp-"));
  const pipe =
    process.platform === "win32"
      ? "\\\\.\\pipe\\kraka-" + crypto.randomUUID()
      : join(bridgeDir, "control");
  const bridge = createServer((socket) => {
    sockets.add(socket);
    const reader = createInterface({ input: socket });
    reader.on("line", (line) => {
      const event = v.parse(fixtureEvent, JSON.parse(line));
      if (event.kind === "observer") links.set("observer", socket);
      if (event.kind === "listening" && event.role) links.set(event.role, socket);
      if (windows && event.pid && (event.kind === "listening" || event.kind === "observer"))
        exits.add(windows.observeExit(event.pid));
      if (windows && event.kind === "opened" && event.session?.kind === "running")
        exits.add(windows.observeExit(event.session.process.pid));
      events.push(event);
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
  const until = (label: string, match: (event: PreviewFixtureEvent) => boolean, since = 0) =>
    events.until(match, since, observationMs).catch((cause) => {
      const seen = events.items.slice(-8).map((event) => event.event ?? event.kind);
      throw Error(`Missing ${label}; observed ${seen.join(", ")}`, { cause });
    });
  const order = (target: string, line: string) => {
    const socket = links.get(target);
    if (!socket || socket.destroyed) throw Error(`No fixture ${target} connection`);
    socket.write(line + "\n");
  };
  const clientDir = join(pair.stateDir, "owner");
  const home = join(dir, "shell-home");
  await mkdir(home);
  // The environment browser needs the user's real home: on macOS a browser started with an
  // empty one never sends a request. The shell's own startup files are kept out separately.
  // The daemon starts without SHELL, as under a container's exec or a service manager, so the
  // terminal has to find the account shell itself.
  const inherited = Object.fromEntries(
    Object.entries(site.env).filter(([name]) => name !== "SHELL"),
  );
  const env = {
    ...inherited,
    PATH: site.env.PATH,
    ZDOTDIR: home,
    HISTFILE: join(home, "history"),
    KRAKA_CLIENT_DIR: clientDir,
    KRAKA_FIXTURE_PIPE: pipe,
    ...(process.env.KRAKA_PREVIEW_CHROME
      ? { KRAKA_PREVIEW_CHROME: process.env.KRAKA_PREVIEW_CHROME }
      : {}),
  };
  const installed = { ...site, cwd: repository.path, state: join(pair.stateDir, "host"), env };
  const peers = Bun.spawn([process.execPath, join(import.meta.dir, "executor-tool-client.ts")], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
    ipc: (raw) => peerEvents.push(v.parse(peerEvent, raw)),
  });
  const peerEvents = new Journal<v.InferOutput<typeof peerEvent>>();
  const devices = new Set<PreviewDevice>();
  let daemon: ReturnType<typeof startInstalled> | undefined;
  let browserDaemon: Bun.Subprocess<"ignore", "pipe", "inherit"> | undefined;
  let control: { close(): void } | undefined;
  async function close() {
    const failures: unknown[] = [];
    const step = async (run: () => unknown) => {
      try {
        await run();
      } catch (error) {
        failures.push(error);
      }
    };
    await step(() => Promise.all([...devices].map((device) => device.close())));
    await step(() => control?.close());
    await step(() => terminate(peers, () => peers.send({ action: "close" })));
    if (links.get("http") && !links.get("http")?.destroyed)
      await step(() => order("http", "finish"));
    const running = daemon?.child ?? browserDaemon;
    if (running) {
      await step(async () => {
        if (links.get("observer") && !links.get("observer")?.destroyed)
          order("observer", JSON.stringify({ op: "stop" }));
        else running.kill();
        // The daemon waits for its browser, which the product bounds, and then for the rest.
        await within(
          running.exited,
          PREVIEW_BROWSER_SHUTDOWN_MS + 20_000,
          "Preview daemon shutdown",
        );
      });
      await step(() => (daemon ? daemon.close() : terminate(running)));
    }
    await step(() => {
      for (const wait of exits) wait();
    });
    for (const child of children) await step(() => verifyGone(child));
    // On Windows the browser's last helpers can release the profile a moment after they exit.
    await step(() => removeFixtureState(join(installed.state, "preview-profiles")));
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => bridge.close(() => done()));
    await rm(bridgeDir, { recursive: true, force: true });
    await step(() => pair.close());
    if (failures.length) throw new AggregateError(failures, "Preview site cleanup failed");
  }
  try {
    const owner = pair.owner;
    const [viewOnly, operator] = pair.clients;
    if (!viewOnly || !operator) throw Error("Missing paired devices");
    owner.close();
    viewOnly.close();
    operator.close();
    await pair.host.stop();
    let endpoint: string;
    let origin: string;
    if (mode.kind === "foreground") {
      daemon = startInstalled(installed, "--print-pairing");
      const ready = await daemon.ready();
      if (ready.environmentId !== pair.identity.id) throw Error("Wrong published identity");
      const invitation = await daemon.next(pairingRecord);
      if (invitation.environmentId !== ready.environmentId) throw Error("Wrong invitation");
      const prompt = await daemon.next(ownerPrompt);
      if (prompt.deviceId !== owner.device.deviceId) throw Error("Foreign owner prompt");
      await daemon.input("register " + prompt.confirmationCode);
      await daemon.next(v.object({ kind: v.literal("owner.registered") }));
      endpoint = ready.endpoint;
      const http = new URL(ready.endpoint);
      http.protocol = "http:";
      origin = http.origin;
    } else {
      // The TLS listener hosts the writer once the paired state names its local owner.
      const signer = {
        kind: "device" as const,
        deviceId: owner.device.deviceId,
        keyId: owner.device.keyId,
      };
      await writeFile(
        join(installed.state, "local-owner.json"),
        JSON.stringify({
          principalId: owner.principal.id,
          signer,
          publicKey: executorPublicKey(owner.device.publicKey).export({
            format: "pem",
            type: "spki",
          }),
          permissions: DEFAULT_DEVICE_PERMISSIONS,
        }),
        { mode: 0o600 },
      );
      browserDaemon = Bun.spawn(
        [
          installed.bin,
          "daemon",
          "--state-dir",
          installed.state,
          "--listen",
          mode.listen,
          "--port",
          String(mode.port),
          "--tls-cert",
          mode.certificate,
          "--tls-key",
          mode.privateKey,
          "--public-origin",
          mode.publicOrigin,
        ],
        { cwd: installed.cwd, env, stdin: "ignore", stdout: "pipe", stderr: "inherit" },
      );
      const first = await within(
        browserDaemon.stdout.getReader().read(),
        observationMs,
        "TLS daemon ready record",
      );
      const ready = v.parse(
        v.object({ kind: v.literal("ready"), origin: v.string() }),
        JSON.parse(new TextDecoder().decode(first.value)),
      );
      if (!ready.origin) throw Error("The TLS daemon published no origin");
      origin = mode.publicOrigin;
      const secure = new URL("/ws", mode.connect ?? mode.publicOrigin);
      secure.protocol = "wss:";
      endpoint = secure.href;
    }
    await until("daemon observer", (event) => event.kind === "observer");
    const credentials = (device: typeof owner): Credentials => ({
      identity: pair.identity,
      principal: device.principal,
      signer: { kind: "device", deviceId: device.device.deviceId, keyId: device.device.keyId },
      sign: device.device.sign,
    });
    let send: (
      method: SignedRequest["method"],
      payload: unknown,
    ) => Promise<import("@kraka/protocol").CommandReceipt>;
    if (mode.kind === "foreground") {
      const admin = await connectDevice(origin, pair.identity, owner.device, owner.principal);
      control = admin;
      send = (method, payload) =>
        admin.request({ method, commandId: commandId(), payload } as Parameters<
          typeof admin.request
        >[0]);
    } else {
      // The TLS listener leaves thread and executor commands to the writer's own local endpoint.
      const publication = await readInstancePublication(installed.state);
      if (!publication) throw Error("The TLS daemon published no writer instance");
      const admin = await connectCommands(
        publication,
        { kind: "device", deviceId: owner.device.deviceId, keyId: owner.device.keyId },
        (value) => owner.device.sign(value),
        () => {},
      );
      control = admin;
      send = async (method, payload) => (await admin.send(method, payload)).receipt;
    }
    accepted(
      await send("executor.configure", {
        expectedVersion: null,
        registration: {
          family: "replay",
          instanceId: "primary",
          enabled: true,
          displayName: "primary",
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
      }),
      "executorConfigured",
    );
    accepted(
      await send("executor.refresh", { projectId: pair.projectId, instanceId: "primary" }),
      "executorRefreshed",
    );
    const started = accepted(
      await send("thread.start", {
        projectId: pair.projectId,
        worktreeId: null,
        content: { text: "preview", references: [], attachments: [] },
      }),
      "threadStarted",
    );
    const threadId: ThreadId = started.threadId;
    const attemptId: AttemptId = v.parse(AttemptIdSchema, started.attemptId);
    const offer = await until(
      "the attempt's tool configuration",
      (event) => event.kind === "family" && event.event === "tools" && event.attempt === attemptId,
    );
    peers.send({ action: "install", attempt: attemptId, tools: offer.tools });
    const installedTools = await peerEvents.until(
      (event) =>
        event.event === "error" || (event.event === "installed" && event.attempt === attemptId),
      0,
      observationMs,
    );
    if (installedTools.event === "error") throw Error(installedTools.reason ?? "Tool peer failed");
    await until(
      "the attempt's first input",
      (event) => event.kind === "family" && event.event === "start" && event.attempt === attemptId,
    );
    const executorProcess = await until(
      "the executor process listener",
      (event) => event.kind === "listening" && event.role === "raw" && event.attempt === attemptId,
    );
    if (!executorProcess.pid || !executorProcess.port) throw Error("Missing executor process");
    const executorIdentity = {
      pid: executorProcess.pid,
      startedAt: await writerStart(executorProcess.pid),
    };
    children.push(executorIdentity);
    async function open(which: "owner" | "viewOnly" | "operator") {
      const device = which === "owner" ? owner : which === "viewOnly" ? viewOnly! : operator!;
      const opened = await openDevice(endpoint, credentials(device));
      devices.add(opened);
      return opened;
    }
    return {
      identity: pair.identity,
      projectId: pair.projectId,
      threadId,
      attemptId,
      events,
      until,
      origin,
      close,
      open,
      /** One order for the daemon's own fixture controls, sent on the private pipe. */
      order: (message: object) => order("observer", JSON.stringify(message)),
      executor: {
        instanceId: "primary",
        attemptId,
        process: executorIdentity,
        rawPort: executorProcess.port,
        /** The executor's own signed bridge, with the grant its real attempt installed. */
        async callTool(name: string, payload: unknown, command: CommandId = commandId()) {
          const since = peerEvents.items.length;
          peers.send({ action: "call", attempt: attemptId, name, payload, id: command });
          const done = await peerEvents.until(
            (event) =>
              event.event === "error" || (event.event === "completed" && event.id === command),
            since,
            observationMs,
          );
          if (done.event === "error" || !done.receipt)
            throw Error(done.reason ?? "Missing tool receipt for " + name);
          return done.receipt;
        },
        /** Requests the raw listener read and never answered. */
        rawHeld: () =>
          events.items
            .filter((event) => event.kind === "held" && event.attempt === attemptId)
            .reduce((most, event) => Math.max(most, event.count ?? 0), 0),
        /** Requests the raw listener answered with bytes that are not HTTP. */
        rawAccepted: () =>
          events.items
            .filter((event) => event.kind === "accepted" && event.attempt === attemptId)
            .reduce((most, event) => Math.max(most, event.count ?? 0), 0),
      },
      /** Open the thread's terminal and run one startup command on its real PTY. */
      async startService(marker: string) {
        const since = events.items.length;
        let receipt: import("@kraka/protocol").CommandReceipt;
        if (mode.kind === "foreground") {
          // The installed command line opens the terminal with the registered owner's device.
          const id = v.parse(CommandIdSchema, crypto.randomUUID());
          const child = Bun.spawn(
            [
              installed.bin,
              "terminal",
              "open",
              "--thread",
              threadId,
              "--cols",
              "120",
              "--rows",
              "40",
              "--command-id",
              id,
              "--state-dir",
              installed.state,
            ],
            { env, cwd: installed.cwd, stdout: "pipe", stderr: "pipe" },
          );
          const [code, out, err] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
          ]);
          if (!out.trim()) throw Error("Terminal CLI failed (" + code + "): " + err);
          receipt = v.parse(CommandReceiptSchema, JSON.parse(out.trim()));
        } else {
          // The TLS listener registers no command-line device, so the paired owner asks directly.
          const device = await open("owner");
          receipt = await device.request("terminal.open", {
            threadId,
            grid: { cols: 120, rows: 40 },
          });
        }
        if (receipt.kind !== "accepted")
          throw Error(`Terminal did not open: ${JSON.stringify(receipt)}`);
        const session = accepted(receipt, "terminalSession").session;
        if (session.kind !== "running") throw Error("Missing live shell");
        await until(
          "the terminal's PTY",
          (e) => e.kind === "opened" && e.session?.terminalId === session.terminalId,
        );
        order(
          "observer",
          JSON.stringify({
            op: "startup",
            terminalId: session.terminalId,
            command: `kraka --fixture-listener ${marker}`,
          }),
        );
        const bound = await until(
          "the service child's bind event",
          (event) => event.kind === "listening" && event.role === "http",
          since,
        );
        if (!bound.pid || !bound.port) throw Error("Missing service bind event");
        // The coordinator reads the start time itself instead of trusting the child or the daemon.
        const identity = { pid: bound.pid, startedAt: await writerStart(bound.pid) };
        children.push(identity);
        return {
          session,
          port: bound.port,
          process: identity,
          url: (path = "/") => `http://127.0.0.1:${bound.port}${path}`,
          color: (value: string) => order("http", "color " + value),
        };
      },
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
export type PreviewSite = Awaited<ReturnType<typeof startPreviewSite>>;
