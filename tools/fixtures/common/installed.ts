import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { openDeviceCredentials } from "@kraka/cli-client";
import { daemonVersion } from "@kraka/daemon/build";
import { openAccessHost } from "@kraka/daemon/testing";
import { InstancePublicationSchema, readInstancePublication } from "@kraka/environment";
import {
  DeviceIdSchema,
  DeviceKeyIdSchema,
  DevicePrincipalSchema,
  EnvironmentIdentitySchema,
  P256PublicKeySchema,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  buildArtifact,
  hostTarget,
  installArtifact,
  readArtifact,
} from "../../release/package-release";
import {
  captureStderr,
  removeFixtureState,
  stopConnectedChild,
  within,
} from "../shared/replay-process";

export async function releaseForRoot(root: string, outputDirectory: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      join(root, "tools/release/package-release.ts"),
      "--host",
      "--out",
      outputDirectory,
    ],
    { cwd: root, stdout: "pipe", stderr: "pipe" },
  );
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw Error("Build failed: " + err);
  return readArtifact(v.parse(v.object({ archive: v.string() }), JSON.parse(out)).archive);
}
export async function hostRelease(out: string, interfaceDirectory?: string) {
  return process.env.KRAKA_TEST_ARCHIVE
    ? readArtifact(resolve(process.env.KRAKA_TEST_ARCHIVE))
    : buildArtifact({
        ...hostTarget(),
        version: daemonVersion,
        outputDirectory: out,
        ...(interfaceDirectory ? { interfaceDirectory } : {}),
      });
}
export async function installedDirectory(dir: string, bin: string) {
  const cwd = join(dir, "workspace"),
    client = join(dir, "client"),
    state = join(dir, "state");
  await mkdir(cwd, { recursive: true });
  const git = Bun.which("git");
  if (!git) throw Error("Git is required");
  const system = process.env.SystemRoot ?? "C:\\Windows";
  const paths = [dirname(bin)];
  if (process.platform === "win32")
    paths.push(
      dirname(git),
      join(system, "System32"),
      join(system, "System32", "WindowsPowerShell", "v1.0"),
    );
  else {
    const tools = await mkdtemp(join(dir, "path-"));
    await symlink(git, join(tools, "git"));
    paths.push(tools);
  }
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !["PATH", "NODE_PATH"].includes(key.toUpperCase()),
    ),
  );
  const env = { ...inherited, PATH: paths.join(delimiter), KRAKA_CLIENT_DIR: client };
  if (Bun.which("bun", { PATH: env.PATH, cwd })) throw Error("Bun visible in product PATH");
  const selected = Bun.which(basename(bin), { PATH: env.PATH, cwd });
  if (!selected || (await realpath(selected)) !== (await realpath(bin)))
    throw Error("Installed program missing from product PATH");
  return { bin: selected, cwd, state, client, env };
}
type Installation = Awaited<ReturnType<typeof installedDirectory>>;
const recordMs = 15000;
const startupMs = 45000;
function recordKind(schema: v.GenericSchema) {
  const kind =
    "entries" in schema && schema.entries && typeof schema.entries === "object"
      ? Reflect.get(schema.entries, "kind")
      : null;
  const literal = kind && typeof kind === "object" ? Reflect.get(kind, "literal") : null;
  return typeof literal === "string" ? `"${literal}" record` : "record";
}
function lineKind(line: string) {
  try {
    const kind: unknown = Reflect.get(Object(JSON.parse(line)), "kind");
    return typeof kind === "string" ? kind : "record without a kind";
  } catch {
    return "line that is not JSON";
  }
}
export async function runIdentity(site: Installation) {
  const child = Bun.spawn([site.bin, "identity", "--state-dir", site.state, "--json"], {
    cwd: site.cwd,
    env: site.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw Error("Installed identity failed: " + err);
  return v.parse(
    v.strictObject({ environmentId: EnvironmentIdentitySchema.entries.id }),
    JSON.parse(out),
  ).environmentId;
}
export function startInstalled(site: Installation, mode?: string, stderrLimit?: number) {
  const start = performance.now();
  const child = Bun.spawn([site.bin, "start", "--state-dir", site.state, ...(mode ? [mode] : [])], {
    cwd: site.cwd,
    env: site.env,
    ipc() {},
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const { tail: stderrTail, drained: errors } = captureStderr(child.stderr, stderrLimit);
  const lines = createInterface({ input: Readable.fromWeb(child.stdout), crlfDelay: Infinity });
  const reader = lines[Symbol.asyncIterator]();
  const records: string[] = [];
  async function next<S extends v.GenericSchema>(
    schema: S,
    budgetMs = recordMs,
  ): Promise<v.InferOutput<S>> {
    const result = await within(reader.next(), budgetMs, "Installed daemon output").catch(
      (cause) => {
        throw Error(
          `Installed daemon printed no ${recordKind(schema)} within ${budgetMs} ms, ${Math.round(performance.now() - start)} ms after it was started. Records before it: ${JSON.stringify(records)}. Standard error so far: ${JSON.stringify(stderrTail())}`,
          { cause },
        );
      },
    );
    if (!result.done) records.push(lineKind(result.value));
    if (result.done) {
      const code = await child.exited;
      throw Error(
        `Daemon exited before record (exit ${code}, signal ${child.signalCode ?? "none"}, state directory ${existsSync(site.state) ? "present" : "absent"}): ${await errors}`,
      );
    }
    return v.parse(schema, JSON.parse(result.value));
  }
  async function ready() {
    const { publication } = await next(
      v.strictObject({ kind: v.literal("ready"), publication: InstancePublicationSchema }),
      startupMs,
    );
    if (
      publication.pid !== child.pid ||
      !Bun.deepEquals(await readInstancePublication(site.state), publication)
    )
      throw Error("Unconfirmed installed instance");
    return publication;
  }
  async function input(line: string) {
    child.stdin.write(line + "\n");
    await child.stdin.flush();
  }
  async function register(request?: v.InferOutput<typeof ownerStep>) {
    const step = request ?? (await next(ownerStep));
    if (step.kind === "owner.registered") {
      const local = await openDeviceCredentials(join(site.client, "device.sqlite"));
      try {
        const saved = local.load(step.environmentId);
        if (saved?.kind !== "registered")
          throw Error("The daemon registered an owner this disposable CLI does not hold");
        return { identity: saved.identity, principal: step.principal };
      } finally {
        local.close();
      }
    }
    const prompt = step;
    const local = await openDeviceCredentials(join(site.client, "device.sqlite"));
    try {
      if (
        prompt.deviceId !== local.deviceId ||
        prompt.keyId !== local.keyId ||
        prompt.publicKey !== local.publicKey
      )
        throw Error("Confirmation does not identify this disposable CLI");
      const host = await openAccessHost(site.state, {
        present: async () => true,
        approve: async (detail) =>
          detail.operation === "bootstrap" &&
          detail.environment.id === prompt.identity.id &&
          detail.deviceId === prompt.deviceId &&
          detail.keyId === prompt.keyId &&
          detail.publicKey === prompt.publicKey,
      });
      try {
        if (
          (await host.trusted.confirm({
            kind: "bootstrap",
            environment: prompt.identity,
            deviceId: local.deviceId,
            keyId: local.keyId,
            publicKey: local.publicKey,
          })) !== "registered"
        )
          throw Error("Disposable owner bootstrap failed");
      } finally {
        host.close();
      }
    } finally {
      local.close();
    }
    await input("register " + prompt.confirmationCode);
    const owner = await next(
      v.object({ kind: v.literal("owner.registered"), principal: DevicePrincipalSchema }),
    );
    return { identity: prompt.identity, principal: owner.principal };
  }
  async function own(deviceId: string) {
    const step = await next(ownerStep);
    if (step.kind === "owner.registered") return;
    if (step.deviceId !== deviceId) throw Error("Foreign owner prompt");
    await input("register " + step.confirmationCode);
    await next(ownerRegistered);
  }
  return {
    child,
    stderrTail,
    next,
    ready,
    register,
    own,
    start,
    input,
    async close() {
      try {
        await stopConnectedChild(child);
      } finally {
        lines.close();
        await errors;
      }
    },
  };
}
export const ownerPrompt = v.object({
  kind: v.literal("owner.confirm"),
  identity: EnvironmentIdentitySchema,
  deviceId: DeviceIdSchema,
  keyId: DeviceKeyIdSchema,
  publicKey: P256PublicKeySchema,
  confirmationCode: v.pipe(v.string(), v.regex(/^\d{6}$/)),
});
export const ownerRegistered = v.object({
  kind: v.literal("owner.registered"),
  environmentId: EnvironmentIdentitySchema.entries.id,
  principal: DevicePrincipalSchema,
});
export const ownerStep = v.union([ownerPrompt, ownerRegistered]);
export const pairingRecord = v.strictObject({
  kind: v.literal("pairing"),
  environmentId: EnvironmentIdentitySchema.entries.id,
  inviteId: v.string(),
  url: v.string(),
  expiresAt: v.number(),
});
export async function disposableRelease<T>(
  artifact: Awaited<ReturnType<typeof hostRelease>>,
  run: (site: Installation, dir: string) => Promise<T>,
) {
  const dir = await mkdtemp(join(tmpdir(), "kraka-installed-"));
  let outcome: { kind: "success"; value: T } | { kind: "failure"; error: unknown };
  try {
    outcome = {
      kind: "success",
      value: await run(
        await installedDirectory(dir, await installArtifact(artifact, join(dir, "prefix"))),
        dir,
      ),
    };
  } catch (error) {
    outcome = { kind: "failure", error };
  }
  try {
    await removeFixtureState(dir);
  } catch (error) {
    if (outcome.kind === "failure")
      throw new AggregateError(
        [outcome.error, error],
        "Installed fixture failed and its directory could not be removed",
      );
    throw error;
  }
  if (outcome.kind === "failure") throw outcome.error;
  return outcome.value;
}
