import { appendFileSync, mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as v from "valibot";

const entry = join(import.meta.dir, "web-daemon.ts");

const readySchema = v.object({
  event: v.literal("ready"),
  origin: v.string(),
  pairingUrl: v.string(),
  inviteId: v.string(),
  projectId: v.string(),
  threadId: v.string(),
  threads: v.record(v.string(), v.string()),
  stateDir: v.string(),
  restarted: v.boolean(),
  instanceId: v.string(),
  models: v.record(v.string(), v.string()),
  stubInstanceId: v.string(),
  recentFolders: v.array(v.string()),
});
const responseSchema = v.object({
  response: v.string(),
  value: v.optional(v.unknown()),
  error: v.optional(v.string()),
});
export type WebDaemonReady = v.InferOutput<typeof readySchema>;

export async function startWebDaemon(options: {
  interfaceDirectory: string;
  stateDir?: string;
  port?: number;
  paceMs?: number;
  trace?: string;
  scratch?: string;
  tls?: { readonly cert: string; readonly key: string; readonly publicOrigin: string };
  linkedOrigins?: readonly string[];
  machineLabel?: string;
}) {
  const events: unknown[] = [];
  const scratch = options.scratch ?? (await mkdtemp(join(tmpdir(), "kraka-web-daemon-")));
  if (options.trace !== undefined) mkdirSync(dirname(options.trace), { recursive: true });
  const waiting = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
  const ready = Promise.withResolvers<WebDaemonReady>();
  const child = Bun.spawn(
    [
      process.execPath,
      entry,
      "--interface",
      options.interfaceDirectory,
      ...(options.stateDir ? ["--state-dir", options.stateDir] : []),
      ...(options.port === undefined ? [] : ["--port", String(options.port)]),
      ...(options.paceMs === undefined ? [] : ["--pace", String(options.paceMs)]),
      ...(options.tls === undefined
        ? []
        : [
            "--tls-cert",
            options.tls.cert,
            "--tls-key",
            options.tls.key,
            "--public-origin",
            options.tls.publicOrigin,
          ]),
      ...(options.linkedOrigins ?? []).flatMap((origin) => ["--linked-origin", origin]),
      ...(options.machineLabel === undefined ? [] : ["--machine-label", options.machineLabel]),
      "--scratch",
      scratch,
    ],
    {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      ipc(message) {
        const answer = v.safeParse(responseSchema, message);
        if (answer.success) {
          const pending = waiting.get(answer.output.response);
          waiting.delete(answer.output.response);
          if (answer.output.error !== undefined) pending?.reject(Error(answer.output.error));
          else pending?.resolve(answer.output.value);
          return;
        }
        const started = v.safeParse(readySchema, message);
        if (started.success) ready.resolve(started.output);
        events.push(message);
      },
    },
  );
  const lines: string[] = [];
  const stderr = (async () => {
    const decoder = new TextDecoder();
    let partial = "";
    for await (const chunk of child.stderr) {
      const text = partial + decoder.decode(chunk, { stream: true });
      const parts = text.split("\n");
      partial = parts.pop() ?? "";
      lines.push(...parts.filter((line) => !line.startsWith("Checkpoint boundary timing ")));
      if (lines.length > 400) lines.splice(0, lines.length - 400);
      if (options.trace !== undefined && parts.length)
        appendFileSync(options.trace, `${parts.join("\n")}\n`);
    }
    if (partial) lines.push(partial);
  })();
  const tail = (count = 40) => lines.slice(-count).join("\n");
  const removeScratch = () => rm(scratch, { recursive: true, force: true });
  let ending = false;
  void child.exited.then(async (code) => {
    await stderr;
    const failure = Error(`The web daemon exited with ${code}: ${tail()}`);
    if (!ending) console.error(failure.message);
    ready.reject(failure);
    for (const pending of waiting.values()) pending.reject(failure);
    waiting.clear();
  });
  function request(
    op:
      | "invite"
      | "pending"
      | "approve"
      | "reject"
      | "clock"
      | "deviceKey"
      | "release"
      | "stop"
      | "folders"
      | "fullAccess"
      | "stub"
      | "rounds",
    extra: object = {},
  ) {
    const id = crypto.randomUUID();
    const answer = Promise.withResolvers<unknown>();
    waiting.set(id, answer);
    child.send({ ...extra, id, op });
    return answer.promise;
  }
  const started = await ready.promise.catch(async (error) => {
    child.kill();
    await child.exited;
    await removeScratch();
    throw error;
  });
  return {
    ...started,
    events,
    request,
    tail,
    scratch,
    async stop() {
      ending = true;
      if (child.exitCode === null && child.signalCode === null) {
        await request("stop").catch(() => undefined);
        await Promise.race([child.exited, Bun.sleep(10_000)]);
        if (child.exitCode === null) child.kill();
      }
      await child.exited;
      await removeScratch();
    },
    async kill() {
      ending = true;
      child.kill("SIGKILL");
      await child.exited;
    },
  };
}
