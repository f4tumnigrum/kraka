import { join } from "node:path";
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
}) {
  const events: unknown[] = [];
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
  const stderr = new Response(child.stderr).text();
  let ending = false;
  void child.exited.then(async (code) => {
    const failure = Error(`The web daemon exited with ${code}: ${(await stderr).slice(-4000)}`);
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
      | "fullAccess",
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
    throw error;
  });
  return {
    ...started,
    events,
    request,
    async stop() {
      ending = true;
      if (child.exitCode === null && child.signalCode === null) {
        await request("stop").catch(() => undefined);
        await Promise.race([child.exited, Bun.sleep(10_000)]);
        if (child.exitCode === null) child.kill();
      }
      await child.exited;
    },
    async kill() {
      ending = true;
      child.kill("SIGKILL");
      await child.exited;
    },
  };
}
