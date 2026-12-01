import { existsSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  PortListeningAddressSchema,
  PortNumberSchema,
  PortObservationResultSchema,
  PortServiceIdSchema,
  type PortService,
  type ProcessIdentity,
  type ThreadId,
  type ExecutorInstanceId,
  type AttemptId,
  type ProjectId,
  ProcessIdentitySchema,
} from "@kraka/protocol";
import {
  observeServices,
  readProject,
  readThread,
  writerStart,
  type EnvironmentStore,
  type LocalActor,
  type OsListeningSocket,
  type RegisteredDevelopmentService,
} from "@kraka/environment";

type ProcessParent = { pid: number; parent: number };
type ListenerRow = Omit<OsListeningSocket, "process"> & { pid: number | null };
const shellRow = v.object({ pid: v.number(), parent: v.number() });

/**
 * The daemon's PATH may hold nothing but its own program, so every system tool is named by its path.
 * macOS: lsof and ps. Linux: ss (iproute2) and ps. Windows: netstat and PowerShell.
 */
function systemTool(name: "lsof" | "ps" | "ss" | "netstat.exe" | "powershell.exe") {
  const root = process.env.SystemRoot ?? "C:\\Windows";
  const candidates =
    name === "netstat.exe"
      ? [join(root, "System32", name)]
      : name === "powershell.exe"
        ? [join(root, "System32", "WindowsPowerShell", "v1.0", name)]
        : name === "ps"
          ? ["/bin/ps", "/usr/bin/ps"]
          : name === "lsof"
            ? ["/usr/sbin/lsof", "/usr/bin/lsof"]
            : ["/usr/bin/ss", "/usr/sbin/ss", "/sbin/ss", "/bin/ss"];
  const found = candidates.find((path) => existsSync(path)) ?? Bun.which(name);
  if (!found) throw Error("Operating system listener sample unavailable");
  return found;
}

/** One awaited child per table keeps the daemon loop free while the operating system answers. */
async function command(tool: Parameters<typeof systemTool>[0], args: string[]) {
  const child = Bun.spawn([systemTool(tool), ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    env: { ...process.env, LC_ALL: "C" },
  });
  const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (code !== 0) throw Error("Operating system listener sample unavailable");
  return output;
}

function address(raw: string, family?: "ipv4" | "ipv6") {
  const input = raw.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  // lsof prints a wildcard bind as "*" and names its family in the type field.
  if (input === "*")
    return family
      ? v.parse(PortListeningAddressSchema, {
          kind: family,
          address: family === "ipv4" ? "0.0.0.0" : "::",
        })
      : null;
  const ipv4 = v.safeParse(v.pipe(v.string(), v.ipv4()), input);
  if (ipv4.success)
    return v.parse(PortListeningAddressSchema, { kind: "ipv4", address: ipv4.output });
  const ipv6 = v.safeParse(v.pipe(v.string(), v.ipv6()), input);
  if (!ipv6.success) return null;
  const parsed = v.safeParse(PortListeningAddressSchema, { kind: "ipv6", address: ipv6.output });
  return parsed.success ? parsed.output : null;
}

function splitEndpoint(raw: string, family?: "ipv4" | "ipv6") {
  const ipv6 = /^\[([^\]]+)\]:(\d+)$/.exec(raw);
  const endpoint = ipv6 ?? /^(.+):(\d+)$/.exec(raw);
  if (!endpoint) return null;
  const port = v.safeParse(PortNumberSchema, Number(endpoint[2]));
  return port.success ? { port: port.output, address: address(endpoint[1]!, family) } : null;
}

async function linuxListeners(): Promise<ListenerRow[]> {
  const lines = (await command("ss", ["-ltnpH"])).trim().split("\n").filter(Boolean);
  const listeners: ListenerRow[] = [];
  for (const line of lines) {
    const fields = line.trim().split(/\s+/);
    // ss prints a dual-stack IPv6 wildcard as "*".
    const endpoint = splitEndpoint(fields[3] ?? "", "ipv6");
    if (!endpoint) continue;
    const pid = /pid=(\d+)/.exec(line);
    listeners.push({ ...endpoint, pid: pid ? Number(pid[1]) : null });
  }
  return listeners;
}

async function macListeners(): Promise<ListenerRow[]> {
  const output = await command("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpnt"]);
  let pid: number | null = null;
  let family: "ipv4" | "ipv6" | undefined;
  const listeners: ListenerRow[] = [];
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) {
      pid = Number(line.slice(1));
      continue;
    }
    if (line.startsWith("t")) {
      family = line === "tIPv4" ? "ipv4" : line === "tIPv6" ? "ipv6" : undefined;
      continue;
    }
    if (!line.startsWith("n")) continue;
    const endpoint = splitEndpoint(line.slice(1).split("->")[0] ?? "", family);
    if (!endpoint) continue;
    listeners.push({ ...endpoint, pid });
  }
  return listeners;
}

async function windowsListeners(): Promise<ListenerRow[]> {
  const output = await command("netstat.exe", ["-ano"]);
  const listeners: ListenerRow[] = [];
  for (const line of output.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields[0]?.toUpperCase() !== "TCP" || fields[3]?.toUpperCase() !== "LISTENING") continue;
    const endpoint = splitEndpoint(fields[1] ?? "");
    const pid = Number(fields[4]);
    if (!endpoint || !Number.isSafeInteger(pid) || pid < 1) continue;
    listeners.push({ ...endpoint, pid });
  }
  return listeners;
}

/** Terminal and executor registrations record `writerStart`, so ownership compares the same clock. */
async function processIdentity(pid: number): Promise<ProcessIdentity | null> {
  try {
    return v.parse(ProcessIdentitySchema, { pid, startedAt: await writerStart(pid) });
  } catch {
    return null;
  }
}

async function processParents(): Promise<ProcessParent[]> {
  const output =
    process.platform === "win32"
      ? await command("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
        ])
      : await command("ps", ["-A", "-o", "pid=", "-o", "ppid="]);
  return output
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(
      (row) => row.length === 2 && Number.isSafeInteger(row[0]) && Number.isSafeInteger(row[1]),
    )
    .map(([pid, parent]) => v.parse(shellRow, { pid, parent }));
}

type SampledListener = OsListeningSocket & { pid: number | null };
type OsSample = { listeners: SampledListener[]; parents: Map<number, number> };

export async function sampleOperatingSystem(): Promise<OsSample> {
  const [rows, parents] = await Promise.all([
    process.platform === "darwin"
      ? macListeners()
      : process.platform === "win32"
        ? windowsListeners()
        : linuxListeners(),
    processParents(),
  ]);
  const identities = new Map<number, ProcessIdentity | null>();
  for (const pid of new Set(rows.flatMap((row) => (row.pid === null ? [] : [row.pid]))))
    identities.set(pid, await processIdentity(pid));
  return {
    listeners: rows.map((listener) => ({
      ...listener,
      process: listener.pid === null ? null : (identities.get(listener.pid) ?? null),
    })),
    parents: new Map(parents.map(({ pid, parent }) => [pid, parent])),
  };
}

export function isProcessInTree(
  pid: number,
  ancestor: number,
  parents: ReadonlyMap<number, number>,
) {
  let current = pid;
  const seen = new Set<number>();
  while (current !== ancestor && !seen.has(current)) {
    seen.add(current);
    const parent = parents.get(current);
    if (parent === undefined || parent <= 0) return false;
    current = parent;
  }
  return current === ancestor;
}

export class DevelopmentPortDiscovery {
  private readonly listeners = new WeakMap<object, Map<ThreadId, { close(): void }>>();
  private readonly executors = new Map<
    string,
    {
      projectId: ProjectId;
      threadId: ThreadId;
      instanceId: ExecutorInstanceId;
      attemptId: AttemptId;
      process: ProcessIdentity;
    }
  >();

  constructor(private readonly store: EnvironmentStore) {}

  registerExecutorProcess(input: {
    projectId: ProjectId;
    threadId: ThreadId;
    instanceId: ExecutorInstanceId;
    attemptId: AttemptId;
    process: ProcessIdentity;
  }) {
    const key = `${input.threadId}/${input.attemptId}`;
    const record = { ...input };
    this.executors.set(key, record);
    return () => {
      if (this.executors.get(key) === record) this.executors.delete(key);
    };
  }

  private sampling: Promise<OsSample> | undefined;

  /** Callers arriving during one sample share it. The next call takes a new one. */
  private sample() {
    this.sampling ??= sampleOperatingSystem().finally(() => {
      this.sampling = undefined;
    });
    return this.sampling;
  }

  /**
   * A thread reads only the listeners inside its own terminals' and executor's process trees.
   * Every other listener on the host stays out of its sample, whoever owns it.
   */
  async observe(thread: ThreadId, actor: LocalActor) {
    const { listeners, parents } = await this.sample();
    const registrations = await this.registrations(listeners, parents);
    const roots = [
      ...this.store.services.terminals
        .current()
        .flatMap(({ session }) =>
          session.kind === "running" && session.threadId === thread ? [session.process.pid] : [],
        ),
      ...[...this.executors.values()]
        .filter((executor) => executor.threadId === thread)
        .map((executor) => executor.process.pid),
    ];
    const scoped = listeners
      .filter(
        (listener) =>
          listener.pid !== null &&
          roots.some((root) => isProcessInTree(listener.pid as number, root, parents)),
      )
      .map(({ pid: _pid, ...listener }) => listener);
    return {
      kind: "available" as const,
      observations: observeServices({
        actor,
        thread,
        registrations,
        osListeners: scoped,
        sampledAt: Date.now(),
        environmentId: this.store.writer.environmentId,
        environmentGeneration: this.store.services.developmentPreviews.environmentGeneration,
      }),
    };
  }

  async subscribe(
    peer: object,
    thread: ThreadId,
    actor: LocalActor,
    publish: (result: v.InferOutput<typeof PortObservationResultSchema>) => void,
  ) {
    let views = this.listeners.get(peer);
    if (!views) {
      views = new Map();
      this.listeners.set(peer, views);
    }
    const existing = views.get(thread);
    if (existing) return existing;
    let closed = false;
    let published: string | undefined;
    // Sample on every tick, and tell the viewer only when what it would read has changed.
    const poll = async () => {
      if (closed) return;
      let result: v.InferOutput<typeof PortObservationResultSchema>;
      try {
        result = v.parse(PortObservationResultSchema, await this.observe(thread, actor));
      } catch {
        result = { kind: "unavailable", reason: "unsupported" };
      }
      const content = JSON.stringify(
        result.kind === "available"
          ? result.observations.map((observation) => ({ ...observation, observedAt: 0 }))
          : result,
      );
      if (closed || content === published) return;
      published = content;
      try {
        publish(result);
      } catch {
        published = undefined;
      }
    };
    const timer = setInterval(() => void poll(), 3_000);
    timer.unref();
    const subscription = {
      close() {
        closed = true;
        clearInterval(timer);
        views?.delete(thread);
      },
    };
    views.set(thread, subscription);
    await poll();
    return subscription;
  }

  close(peer: object) {
    const views = this.listeners.get(peer);
    if (!views) return;
    for (const subscription of views.values()) subscription.close();
    views.clear();
    this.listeners.delete(peer);
  }

  async currentService(thread: ThreadId, serviceId: string, port: number, actor: LocalActor) {
    const result = await this.observe(thread, actor);
    if (result.kind !== "available") return null;
    const found = result.observations.find(
      (item) => item.service?.serviceId === serviceId && item.port === port,
    );
    return found?.service ?? null;
  }

  private async registrations(
    listeners: readonly OsListeningSocket[],
    parents: ReadonlyMap<number, number>,
  ): Promise<RegisteredDevelopmentService[]> {
    const sessions = this.store.services.terminals.current();
    const registrations: RegisteredDevelopmentService[] = [];
    for (const executor of this.executors.values()) {
      if ((await processIdentity(executor.process.pid))?.startedAt !== executor.process.startedAt)
        continue;
      const thread = readThread(this.store.db, executor.threadId);
      const binding = await this.store.services.executorTools.current(executor.threadId);
      if (
        !thread ||
        thread.projectId !== executor.projectId ||
        !binding ||
        binding.attemptId !== executor.attemptId ||
        binding.instanceId !== executor.instanceId
      )
        continue;
      for (const listener of listeners.filter(
        (item) => item.process && isProcessInTree(item.process.pid, executor.process.pid, parents),
      )) {
        if (!listener.process) continue;
        registrations.push({
          projectId: executor.projectId,
          threadId: executor.threadId,
          serviceId: v.parse(
            PortServiceIdSchema,
            `${executor.instanceId}/${executor.attemptId}/${listener.process.pid}/${listener.port}`,
          ),
          process: listener.process,
          registration: { kind: "executor", instanceId: executor.instanceId },
        });
      }
    }
    for (const { session } of sessions) {
      if (session.kind !== "running") continue;
      if ((await processIdentity(session.process.pid))?.startedAt !== session.process.startedAt)
        continue;
      const thread = readThread(this.store.db, session.threadId);
      if (!thread) continue;
      const serviceListeners = listeners.filter(
        (listener) =>
          listener.process && isProcessInTree(listener.process.pid, session.process.pid, parents),
      );
      for (const listener of serviceListeners) {
        const process = listener.process;
        if (!process) continue;
        const project = readProject(this.store.db, thread.projectId);
        if (!project) continue;
        registrations.push({
          projectId: thread.projectId,
          threadId: thread.id,
          serviceId: v.parse(
            PortServiceIdSchema,
            `${session.terminalId}/${session.generation}/${process.pid}/${listener.port}`,
          ),
          process,
          registration: {
            kind: "terminal",
            terminal: {
              threadId: session.threadId,
              terminalId: session.terminalId,
              generation: session.generation,
            },
          },
        });
      }
    }
    return registrations;
  }
}
