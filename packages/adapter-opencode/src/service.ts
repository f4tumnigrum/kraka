import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import * as v from "valibot";

export const deadline = 10_000;
export type ServiceConfig = {
  endpoint: string | null;
  executable: string;
  args: readonly string[];
  cwd: string;
  environment: Record<string, string>;
};
const infoSchema = v.object({
  version: v.string(),
  pid: v.number(),
  urls: v.array(v.string()),
  paths: v.object({ tmp: v.string(), data: v.optional(v.string()) }),
  database: v.optional(v.string()),
});
export type ServiceInfo = v.InferOutput<typeof infoSchema>;
export function databaseIdentity(
  info: ServiceInfo,
  environment: Readonly<Record<string, string>> | null = null,
) {
  if (info.database !== undefined || info.paths.data !== undefined)
    return JSON.stringify([info.database ?? null, info.paths.data ?? null]);
  const file = environment?.OPENCODE_DB;
  if (!environment || file === ":memory:") return null;
  const data = environment.XDG_DATA_HOME || join(environment.HOME || homedir(), ".local", "share");
  return JSON.stringify([resolve(data, "opencode", file || "opencode.db"), null]);
}
type Child = ReturnType<typeof spawnService>;
function spawnService(c: ServiceConfig, password: string) {
  return Bun.spawn(
    [c.executable, ...c.args, "serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"],
    {
      cwd: c.cwd,
      env: {
        ...c.environment,
        OPENCODE_PASSWORD: password,
        OPENCODE_SERVER_PASSWORD: password,
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    },
  );
}
async function exited(child: Child, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      child.exited.then(() => true),
      new Promise<boolean>((r) => {
        timer = setTimeout(() => r(false), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function stop(child: Child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    await child.exited;
    return;
  }
  await Promise.resolve(child.stdin.end()).catch(() => {});
  if (!(await exited(child, 2000))) {
    child.kill("SIGKILL");
    if (!(await exited(child, 2000))) throw Error("OpenCode process did not exit");
  }
}
export class OpenCodeService {
  constructor(
    readonly url: string,
    private password: string | undefined,
    private username: string,
    readonly child: Child | null,
  ) {}
  request(path: string, init: RequestInit = {}, signal?: AbortSignal) {
    const headers = new Headers(init.headers);
    if (this.password)
      headers.set(
        "authorization",
        "Basic " + Buffer.from(this.username + ":" + this.password).toString("base64"),
      );
    if (init.body) headers.set("content-type", "application/json");
    return fetch(new URL(path, this.url), {
      ...init,
      headers,
      signal: signal ?? AbortSignal.timeout(deadline),
      redirect: "error",
    });
  }
  async info() {
    const response = await this.request("/api/info");
    if (response.status !== 200) throw Error("OpenCode service probe failed");
    return v.parse(infoSchema, await response.json());
  }
  get local() {
    return (
      this.child !== null ||
      ["127.0.0.1", "localhost", "[::1]"].includes(new URL(this.url).hostname)
    );
  }
  async close() {
    if (this.child) await stop(this.child);
  }
}
async function start(config: ServiceConfig) {
  const username = config.environment.OPENCODE_USERNAME ?? "opencode";
  if (config.endpoint) {
    const url = new URL(config.endpoint);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw Error("Unsupported OpenCode endpoint");
    const password =
      config.environment.OPENCODE_PASSWORD ?? config.environment.OPENCODE_SERVER_PASSWORD;
    if (
      password &&
      url.protocol === "http:" &&
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    )
      throw Error("Remote OpenCode authentication requires HTTPS");
    return new OpenCodeService(url.href, password, username, null);
  }
  const password = crypto.randomUUID(),
    child = spawnService(config, password);
  const output = Readable.fromWeb(child.stdout);
  const lines = createInterface({ input: output });
  const timer = setTimeout(() => lines.close(), deadline);
  try {
    for await (const line of lines) {
      if (!line.startsWith("{")) continue;
      const { url } = v.parse(v.object({ url: v.string() }), JSON.parse(line));
      const endpoint = new URL(url);
      if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !endpoint.port)
        throw Error("OpenCode published a non-loopback endpoint");
      output.resume();
      return new OpenCodeService(endpoint.href, password, username, child);
    }
    throw Error("OpenCode did not publish a loopback endpoint");
  } catch (e) {
    await stop(child);
    throw e;
  } finally {
    clearTimeout(timer);
    lines.close();
  }
}

export class ServiceOwner {
  private current?: Promise<OpenCodeService> | undefined;
  private borrowers = 0;
  private timer?: ReturnType<typeof setTimeout> | undefined;
  private closing: Promise<void> = Promise.resolve();
  constructor(readonly config: ServiceConfig) {}
  async borrow() {
    clearTimeout(this.timer);
    this.borrowers++;
    this.current ??= this.closing.then(() => start(this.config));
    const service = this.current;
    try {
      const value = await service;
      let released = false;
      return {
        value,
        release: async (immediate = false) => {
          if (released) return;
          released = true;
          if (--this.borrowers !== 0) return;
          if (immediate) await this.stop();
          else {
            this.timer = setTimeout(() => {
              void this.stop().catch(() => {});
            }, 30000);
            this.timer.unref();
          }
        },
      };
    } catch (e) {
      this.borrowers--;
      if (this.current === service) this.current = undefined;
      throw e;
    }
  }
  stop() {
    clearTimeout(this.timer);
    const service = this.current;
    if (!service) return this.closing;
    this.current = undefined;
    this.closing = service.then(
      (s) => s.close(),
      () => {},
    );
    return this.closing;
  }
}
