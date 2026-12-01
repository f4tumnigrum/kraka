import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { release, tmpdir, userInfo } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import * as v from "valibot";
import { SshHostAliasSchema } from "@kraka/protocol";
import { waitFile, waitForFileChange } from "../common/file-signal";
import { removeFixtureState, within } from "../shared/replay-process";

export const sshHostAlias = v.parse(SshHostAliasSchema, "kraka-ssh-fixture");
export type SshHostKey = "original" | "rotated";
const fingerprint = v.pipe(v.string(), v.regex(/^SHA256:[A-Za-z0-9+/]{43}$/));
const port = v.pipe(v.number(), v.safeInteger(), v.minValue(1024), v.maxValue(65535));
export const SshManifestSchema = v.strictObject({
  id: v.pipe(v.string(), v.regex(/^kraka-ssh-[0-9a-f]{12}$/)),
  os: v.string(),
  build: v.string(),
  user: v.string(),
  /** The hosted image name and revision. Empty outside a hosted runner. */
  image: v.strictObject({ os: v.string(), version: v.string() }),
  bun: v.literal("1.4.5"),
  ssh: v.pipe(v.string(), v.minLength(1)),
  sshd: v.pipe(v.string(), v.minLength(1)),
  hostAlias: v.literal(sshHostAlias),
  port,
  config: v.string(),
  knownHosts: v.string(),
  agentSocket: v.string(),
  hostKeys: v.strictObject({ original: fingerprint, rotated: fingerprint }),
  listening: v.strictObject({ address: v.literal("127.0.0.1"), port, pid: v.number() }),
});
export type SshManifest = v.InferOutput<typeof SshManifestSchema>;

function program(name: string) {
  const path = Bun.which(name, {
    PATH: [process.env.PATH ?? "", "/usr/sbin", "/sbin"].join(delimiter),
  });
  if (!path) throw Error("Missing program " + name);
  return path;
}
function run(command: string[], env?: Record<string, string>) {
  const result = Bun.spawnSync(command, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    ...(env && { env: { ...process.env, ...env } }),
  });
  if (result.exitCode !== 0)
    throw Error(`${basename(command[0] ?? "")} failed: ${result.stderr.toString().trim()}`);
  return { out: result.stdout.toString().trim(), err: result.stderr.toString().trim() };
}

/** The fixture owns one directory directly under the runner's temporary directory, and nothing else. */
export async function sshFixtureRoot(dir: string) {
  if (process.platform === "win32") throw Error("The SSH fixture needs a POSIX sshd");
  const hosted = process.env.GITHUB_ACTIONS === "true";
  const name = basename(dir);
  const parent = await realpath(process.env.RUNNER_TEMP ?? tmpdir());
  if (
    !/^kraka-ssh-[A-Za-z0-9-]+$/.test(name) ||
    (await realpath(dirname(dir))) !== parent ||
    (hosted &&
      (name !== "kraka-ssh-" + process.env.GITHUB_RUN_ID + "-" + process.env.GITHUB_RUN_ATTEMPT ||
        name !== basename(process.env.CASE_DIR ?? "")))
  )
    throw Error("Unexpected SSH fixture directory");
  return join(parent, name);
}
const files = (root: string) => ({
  reservation: join(root, "reservation"),
  manifest: join(root, "manifest.json"),
  hostKey: (key: SshHostKey) => join(root, "host_" + key),
  clientKey: join(root, "client_ed25519"),
  authorizedKeys: join(root, "authorized_keys"),
  daemonConfig: join(root, "sshd_config"),
  daemonLog: join(root, "sshd.log"),
  daemonPid: join(root, "sshd.pid"),
  config: join(root, "ssh_config"),
  knownHosts: join(root, "known_hosts"),
  agentSocket: join(root, "agent.sock"),
  agentPid: join(root, "agent.pid"),
});
const publicKey = (path: string) =>
  readFileSync(path + ".pub", "utf8")
    .trim()
    .split(" ")
    .slice(0, 2)
    .join(" ");
const keyFingerprint = (path: string) =>
  v.parse(fingerprint, run([program("ssh-keygen"), "-lf", path + ".pub"]).out.split(" ")[1]);

function daemonVersion() {
  const result = Bun.spawnSync([program("sshd"), "-V"], { stdout: "pipe", stderr: "pipe" });
  return (result.stderr.toString() + result.stdout.toString()).trim().split("\n")[0] ?? "";
}

/** Trust only the original host key again, as a fresh client would after pinning it. */
export async function pinOriginalHostKey(root: string, at: number) {
  const f = files(root);
  await writeFile(f.knownHosts, `[127.0.0.1]:${at} ${publicKey(f.hostKey("original"))}\n`, {
    mode: 0o600,
  });
}

/** Start a foreground sshd on the fixture endpoint with one of the two generated host keys. */
export async function startSshd(root: string, at: number, key: SshHostKey) {
  const f = files(root);
  if (existsSync(f.daemonPid)) throw Error("The fixture sshd is already running");
  const version = /OpenSSH_(\d+)\.(\d+)/.exec(daemonVersion());
  const penalties = version && Number(version[1]) * 100 + Number(version[2]) >= 908;
  await writeFile(
    f.daemonConfig,
    [
      `Port ${at}`,
      "ListenAddress 127.0.0.1",
      `HostKey "${f.hostKey(key)}"`,
      `PidFile "${f.daemonPid}"`,
      `AuthorizedKeysFile "${f.authorizedKeys}"`,
      `AllowUsers ${userInfo().username}`,
      "AuthenticationMethods publickey",
      "PubkeyAuthentication yes",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "UsePAM no",
      "StrictModes no",
      "AllowTcpForwarding local",
      "PermitOpen 127.0.0.1:*",
      "GatewayPorts no",
      "PermitTTY no",
      "PermitTunnel no",
      "PermitUserRC no",
      "X11Forwarding no",
      "AllowAgentForwarding no",
      "ForceCommand /usr/bin/false",
      "LogLevel VERBOSE",
      // Newer servers penalise a source whose client stops at the host key. Every client here is loopback.
      ...(penalties ? ["PerSourcePenalties no"] : []),
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  await writeFile(f.daemonLog, "", { mode: 0o600 });
  const child = Bun.spawn([program("sshd"), "-D", "-E", f.daemonLog, "-f", f.daemonConfig], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    detached: true,
  });
  const listening = `Server listening on 127.0.0.1 port ${at}.`;
  try {
    await Promise.race([
      waitForFileChange(
        f.daemonLog,
        () => readFileSync(f.daemonLog, "utf8").includes(listening) && existsSync(f.daemonPid),
        15000,
        "The fixture sshd did not report its listener",
      ),
      child.exited.then(() => {
        throw Error("The fixture sshd exited: " + readFileSync(f.daemonLog, "utf8").trim());
      }),
    ]);
  } catch (error) {
    child.kill();
    await child.exited;
    throw error;
  }
  child.unref();
  // The PID file names the listener itself, which is what a later stop signals.
  return {
    address: "127.0.0.1" as const,
    port: at,
    pid: Number(readFileSync(f.daemonPid, "utf8")),
  };
}

/** Stop the fixture's own sshd by its PID file. sshd removes that file after closing its listener. */
export async function stopSshd(root: string) {
  const f = files(root);
  if (!existsSync(f.daemonPid)) return;
  const pid = v.parse(
    v.pipe(v.number(), v.safeInteger(), v.minValue(2)),
    Number(await readFile(f.daemonPid, "utf8")),
  );
  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    await rm(f.daemonPid, { force: true });
    return;
  }
  await waitForFileChange(
    f.daemonPid,
    () => !existsSync(f.daemonPid),
    15000,
    "The fixture sshd did not stop",
  );
}

async function stopAgent(root: string) {
  const f = files(root);
  if (!existsSync(f.agentPid)) return;
  const pid = v.parse(
    v.pipe(v.number(), v.safeInteger(), v.minValue(2)),
    Number(await readFile(f.agentPid, "utf8")),
  );
  try {
    process.kill(pid, "SIGTERM");
    // The agent unlinks its socket as it exits.
    await waitForFileChange(
      f.agentSocket,
      () => !existsSync(f.agentSocket),
      15000,
      "The fixture SSH agent did not stop",
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
  await rm(f.agentPid, { force: true });
}

export async function sshFixtureDown(dir: string) {
  const root = await sshFixtureRoot(dir);
  if (!existsSync(files(root).reservation)) return;
  try {
    await stopSshd(root);
  } finally {
    try {
      await stopAgent(root);
    } finally {
      await removeFixtureState(root);
    }
  }
}

export async function sshFixtureUp(dir: string): Promise<SshManifest> {
  const root = await sshFixtureRoot(dir);
  if (Bun.version !== "1.4.5") throw Error("Bun 1.4.5 required");
  const ssh = program("ssh"),
    keygen = program("ssh-keygen"),
    agent = program("ssh-agent"),
    add = program("ssh-add");
  program("sshd");
  await mkdir(root, { mode: 0o700 });
  const f = files(root);
  const id = "kraka-ssh-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  await writeFile(f.reservation, id, { flag: "wx", mode: 0o600 });
  try {
    for (const path of [f.hostKey("original"), f.hostKey("rotated"), f.clientKey])
      run([keygen, "-q", "-t", "ed25519", "-N", "", "-C", id, "-f", path]);
    // The login key may open loopback forwards and nothing else.
    await writeFile(
      f.authorizedKeys,
      `restrict,port-forwarding,permitopen="127.0.0.1:*" ${publicKey(f.clientKey)}\n`,
      { mode: 0o600 },
    );
    const reserved = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const at = reserved.port;
    reserved.stop(true);
    // The private key lives in the fixture's own agent. Its file is removed once the agent holds it.
    const keeper = Bun.spawn([agent, "-D", "-a", f.agentSocket], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      detached: true,
    });
    await writeFile(f.agentPid, String(keeper.pid), { mode: 0o600 });
    await Promise.race([
      waitFile(f.agentSocket, 15000),
      keeper.exited.then(() => {
        throw Error("The fixture SSH agent exited");
      }),
    ]);
    keeper.unref();
    run([add, "-q", f.clientKey], { SSH_AUTH_SOCK: f.agentSocket });
    await rm(f.clientKey);
    await writeFile(
      f.config,
      [
        `Host ${sshHostAlias}`,
        "  HostName 127.0.0.1",
        `  Port ${at}`,
        `  User ${userInfo().username}`,
        `  UserKnownHostsFile "${f.knownHosts}"`,
        "  GlobalKnownHostsFile /dev/null",
        `  IdentityAgent "${f.agentSocket}"`,
        `  IdentityFile "${f.clientKey}.pub"`,
        "  IdentitiesOnly yes",
        "  PreferredAuthentications publickey",
        "  UpdateHostKeys no",
        "  CheckHostIP no",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    await pinOriginalHostKey(root, at);
    const listening = await startSshd(root, at, "original");
    const manifest = v.parse(SshManifestSchema, {
      id,
      os: process.platform,
      build: release(),
      user: userInfo().username,
      image: { os: process.env.ImageOS ?? "", version: process.env.ImageVersion ?? "" },
      bun: Bun.version,
      ssh: run([ssh, "-V"]).err,
      sshd: daemonVersion(),
      hostAlias: sshHostAlias,
      port: at,
      config: f.config,
      knownHosts: f.knownHosts,
      agentSocket: f.agentSocket,
      hostKeys: {
        original: keyFingerprint(f.hostKey("original")),
        rotated: keyFingerprint(f.hostKey("rotated")),
      },
      listening,
    });
    await writeFile(f.manifest, JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
    return manifest;
  } catch (error) {
    await sshFixtureDown(dir);
    throw error;
  }
}

/** Read the manifest and require the recorded endpoint to accept a connection now. */
export async function sshFixture(dir: string) {
  const root = await sshFixtureRoot(dir);
  const f = files(root);
  let manifest: SshManifest;
  try {
    manifest = v.parse(SshManifestSchema, JSON.parse(await readFile(f.manifest, "utf8")));
  } catch (error) {
    throw Error("Missing SSH fixture manifest", { cause: error });
  }
  if (
    manifest.os !== process.platform ||
    manifest.user !== userInfo().username ||
    manifest.bun !== Bun.version ||
    manifest.config !== f.config ||
    !existsSync(f.agentSocket)
  )
    throw Error("Invalid SSH fixture");
  const reached = Promise.withResolvers<void>();
  const socket = connect(manifest.port, "127.0.0.1");
  socket.once("connect", () => reached.resolve());
  socket.once("error", () => reached.reject(Error("Missing SSH fixture endpoint")));
  try {
    await within(reached.promise, 5000, "SSH fixture endpoint");
  } finally {
    socket.destroy();
  }
  return {
    root,
    manifest,
    /** Replace the running sshd on the same endpoint. The client's known hosts are left alone. */
    async restart(key: SshHostKey) {
      await stopSshd(root);
      return startSshd(root, manifest.port, key);
    },
    pinOriginal: () => pinOriginalHostKey(root, manifest.port),
  };
}
