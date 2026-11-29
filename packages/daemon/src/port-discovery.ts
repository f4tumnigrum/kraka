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
} from "@kraka/protocol";
import {
  observeServices,
  readProject,
  readThread,
  type FirstSendStore,
  type LocalActor,
  type OsListeningSocket,
  type RegisteredDevelopmentService,
} from "@kraka/environment";

type ProcessParent = { pid: number; parent: number };
const shellRow = v.object({ pid: v.number(), parent: v.number() });

function command(args: string[]) {
  const result = Bun.spawnSync(args, {
    stdout: "pipe",
    stderr: "ignore",
    env: { ...process.env, LC_ALL: "C" },
  });
  if (result.exitCode !== 0) throw Error("Operating system listener sample unavailable");
  return result.stdout.toString();
}

function address(raw: string) {
  const input = raw.replace(/^\[|\]$/g, "");
  const ipv4 = v.safeParse(v.pipe(v.string(), v.ipv4()), input);
  if (ipv4.success)
    return v.parse(PortListeningAddressSchema, { kind: "ipv4", address: ipv4.output });
  const ipv6 = v.safeParse(v.pipe(v.string(), v.ipv6()), input);
  return ipv6.success
    ? v.parse(PortListeningAddressSchema, { kind: "ipv6", address: ipv6.output })
    : null;
}

function splitEndpoint(raw: string) {
  const ipv6 = /^\[([^\]]+)\]:(\d+)$/.exec(raw);
  const endpoint = ipv6 ?? /^([^:]+):(\d+)$/.exec(raw);
  if (!endpoint) return null;
  const port = v.safeParse(PortNumberSchema, Number(endpoint[2]));
  return port.success ? { port: port.output, address: address(endpoint[1]!) } : null;
}

function linuxListeners(): OsListeningSocket[] {
  const lines = command(["ss", "-ltnpH"]).trim().split("\n").filter(Boolean);
  const listeners: OsListeningSocket[] = [];
  for (const line of lines) {
    const fields = line.trim().split(/\s+/);
    const endpoint = splitEndpoint(fields[3] ?? "");
    if (!endpoint) continue;
    const pid = /pid=(\d+)/.exec(line);
    listeners.push({
      ...endpoint,
      process: pid ? processIdentity(Number(pid[1])) : null,
    });
  }
  return listeners;
}

function macListeners(): OsListeningSocket[] {
  const output = command(["lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
  let pid: number | null = null;
  const listeners: OsListeningSocket[] = [];
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) {
      pid = Number(line.slice(1));
      continue;
    }
    if (!line.startsWith("n")) continue;
    const endpoint = splitEndpoint(line.slice(1).split("->")[0] ?? "");
    if (!endpoint) continue;
    listeners.push({ ...endpoint, process: pid ? processIdentity(pid) : null });
  }
  return listeners;
}

function windowsListeners(): OsListeningSocket[] {
  const output = command(["netstat.exe", "-ano", "-p", "tcp"]);
  const listeners: OsListeningSocket[] = [];
  for (const line of output.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields[0]?.toUpperCase() !== "TCP" || fields[3]?.toUpperCase() !== "LISTENING") continue;
    const endpoint = splitEndpoint(fields[1] ?? "");
    const pid = Number(fields[4]);
    if (!endpoint || !Number.isSafeInteger(pid) || pid < 1) continue;
    listeners.push({ ...endpoint, process: processIdentity(pid) });
  }
  return listeners;
}

function processIdentity(pid: number): ProcessIdentity | null {
  try {
    return { pid, startedAt: writerStartSync(pid) };
  } catch {
    return null;
  }
}

function writerStartSync(pid: number) {
  if (process.platform === "win32") {
    const output = command([
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`,
    ]).trim();
    const startedAt = Date.parse(output);
    if (!Number.isSafeInteger(startedAt)) throw Error("Invalid Windows process start time");
    return startedAt;
  }
  const result = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], {
    stdout: "pipe",
    stderr: "ignore",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  if (result.exitCode !== 0) throw Error("Cannot observe process identity");
  const startedAt = Date.parse(`${result.stdout.toString().trim()} GMT`);
  if (!Number.isSafeInteger(startedAt)) throw Error("Invalid process start time");
  return startedAt;
}

function processParents(): ProcessParent[] {
  if (process.platform === "win32") {
    const output = command([
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
    ]);
    return output
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))
      .filter(
        (row) => row.length === 2 && Number.isSafeInteger(row[0]) && Number.isSafeInteger(row[1]),
      )
      .map(([pid, parent]) => v.parse(shellRow, { pid, parent }));
  }
  const output = command(["ps", "-A", "-o", "pid=", "-o", "ppid="]);
  return output
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(
      (row) => row.length === 2 && Number.isSafeInteger(row[0]) && Number.isSafeInteger(row[1]),
    )
    .map(([pid, parent]) => v.parse(shellRow, { pid, parent }));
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
      projectId: import("@kraka/protocol").ProjectId;
      threadId: ThreadId;
      instanceId: ExecutorInstanceId;
      attemptId: AttemptId;
      process: ProcessIdentity;
    }
  >();

  constructor(private readonly store: FirstSendStore) {}

  registerExecutorProcess(input: {
    projectId: import("@kraka/protocol").ProjectId;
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

  async observe(thread: ThreadId, actor: LocalActor) {
    const listeners =
      process.platform === "darwin"
        ? macListeners()
        : process.platform === "win32"
          ? windowsListeners()
          : linuxListeners();
    const parents = new Map(processParents().map(({ pid, parent }) => [pid, parent]));
    const registrations = await this.registrations(listeners, parents);
    return {
      kind: "available" as const,
      observations: observeServices({
        actor,
        thread,
        registrations,
        osListeners: listeners,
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
    const poll = async () => {
      if (closed) return;
      try {
        publish(v.parse(PortObservationResultSchema, await this.observe(thread, actor)));
      } catch {
        publish({ kind: "unavailable", reason: "unsupported" });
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
      if (processIdentity(executor.process.pid)?.startedAt !== executor.process.startedAt) continue;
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
      if (processIdentity(session.process.pid)?.startedAt !== session.process.startedAt) continue;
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
