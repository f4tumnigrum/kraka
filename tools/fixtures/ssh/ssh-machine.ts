import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { delimiter, join, relative } from "node:path";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { readInstancePublication } from "@kraka/environment";

export const sshMachineAlias = "kraka-ssh-machine";
export const sshStrangerAlias = "kraka-ssh-stranger";
const remotePath = "/usr/bin:/bin:/usr/sbin:/sbin";
const socketLimit = 103;

export interface SshMachine {
  readonly root: string;
  readonly home: string;
  readonly config: string;
  readonly knownHosts: string;
  readonly alias: string;
  readonly stranger: string;
  readonly port: number;
  readonly stateDir: string;
  readonly run: (
    command: string,
  ) => Promise<{ code: number | null; stdout: string; stderr: string }>;
  readonly stopHost: () => Promise<void>;
  readonly stop: () => Promise<void>;
}

function program(name: string): string | null {
  return Bun.which(name, {
    PATH: [process.env.PATH ?? "", "/usr/sbin", "/sbin", "/usr/bin"].join(delimiter),
  });
}

export function sshMachineUnavailable(): string | null {
  if (process.platform === "win32") return "the SSH machine fixture needs a POSIX sshd";
  for (const name of ["ssh", "sshd", "ssh-keygen", "tar"])
    if (program(name) === null) return `${name} is not installed`;
  return null;
}

function remoteStateDir(home: string): string {
  return stateDirectoryOf(
    undefined,
    { XDG_STATE_HOME: join(home, ".local", "state") },
    process.platform,
    home,
  );
}

async function sh(command: string[], input?: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const [file, ...args] = command;
    if (file === undefined) throw Error("No command");
    const child = spawn(file, args, {
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    if (input !== undefined) child.stdin?.end(input);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function listening(port: number, ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (open) return;
    if (Date.now() > end) throw Error("The fixture sshd did not start listening");
    await Bun.sleep(50);
  }
}

async function freePort(): Promise<number> {
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = server.port;
  server.stop(true);
  return port;
}

async function gone(pid: number, ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() > end) return false;
    await Bun.sleep(50);
  }
}

export async function startSshMachine(
  base: string = tmpdir(),
  options: { readonly hostKnown?: boolean } = {},
): Promise<SshMachine> {
  const sshd = program("sshd");
  const keygen = program("ssh-keygen");
  const ssh = program("ssh");
  if (sshd === null || keygen === null || ssh === null) throw Error("OpenSSH is not installed");
  const fits = (place: string) =>
    join(remoteStateDir(join(place, "ksm-XXXXXX", "h")), "owner.sock").length <= socketLimit;
  const resolved = await realpath(base);
  const shallow = process.platform === "win32" ? resolved : await realpath("/tmp");
  const parent = fits(resolved) ? resolved : shallow;
  if (!fits(parent))
    throw Error(`No temporary directory is short enough for the remote host's socket: ${base}`);
  const root = await realpath(await mkdtemp(join(parent, "ksm-")));
  const home = join(root, "h");
  const stateDir = remoteStateDir(home);
  for (const dir of [home, join(home, "tmp"), join(root, "keys")])
    await mkdir(dir, { recursive: true, mode: 0o700 });
  const hostKey = join(root, "keys", "host_ed25519");
  const clientKey = join(root, "keys", "client_ed25519");
  for (const key of [hostKey, clientKey]) {
    const made = await sh([
      keygen,
      "-q",
      "-t",
      "ed25519",
      "-N",
      "",
      "-C",
      "kraka-fixture",
      "-f",
      key,
    ]);
    if (made.code !== 0) throw Error(`ssh-keygen failed: ${made.stderr}`);
  }
  const authorized = join(root, "keys", "authorized_keys");
  await writeFile(authorized, await readFile(`${clientKey}.pub`, "utf8"), { mode: 0o600 });
  const shell = join(root, "remote-shell.sh");
  await writeFile(
    shell,
    [
      "#!/bin/sh",
      `HOME='${home}'`,
      `PATH='${remotePath}'`,
      'XDG_CONFIG_HOME="$HOME/.config"',
      'XDG_STATE_HOME="$HOME/.local/state"',
      'XDG_DATA_HOME="$HOME/.local/share"',
      'XDG_CACHE_HOME="$HOME/.cache"',
      'XDG_RUNTIME_DIR="$HOME/tmp"',
      'TMPDIR="$HOME/tmp"',
      "export HOME PATH XDG_CONFIG_HOME XDG_STATE_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_RUNTIME_DIR TMPDIR",
      "unset KRAKA_STATE_DIR SSH_AUTH_SOCK",
      'cd "$HOME" || exit 1',
      'if [ -z "$SSH_ORIGINAL_COMMAND" ]; then exec /bin/sh; fi',
      'exec /bin/sh -c "$SSH_ORIGINAL_COMMAND"',
      "",
    ].join("\n"),
  );
  await chmod(shell, 0o755);
  const port = await freePort();
  const daemonConfig = join(root, "sshd_config");
  const log = join(root, "sshd.log");
  await writeFile(
    daemonConfig,
    [
      `Port ${String(port)}`,
      "ListenAddress 127.0.0.1",
      `HostKey "${hostKey}"`,
      `PidFile "${join(root, "sshd.pid")}"`,
      `AuthorizedKeysFile "${authorized}"`,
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
      "X11Forwarding no",
      "AllowAgentForwarding no",
      "PermitUserEnvironment no",
      `ForceCommand ${shell}`,
      "LogLevel VERBOSE",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  const checked = await sh([sshd, "-t", "-f", daemonConfig]);
  if (checked.code !== 0) throw Error(`sshd refused its configuration: ${checked.stderr}`);
  const daemon = Bun.spawn([sshd, "-D", "-E", log, "-f", daemonConfig], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    await Promise.race([
      listening(port, 15_000),
      daemon.exited.then(async () => {
        throw Error(`The fixture sshd exited: ${await readFile(log, "utf8").catch(() => "")}`);
      }),
    ]);
  } catch (error) {
    daemon.kill();
    await rm(root, { recursive: true, force: true });
    throw error;
  }
  const knownHosts = join(root, "known_hosts");
  await writeFile(
    knownHosts,
    options.hostKnown === false
      ? ""
      : `[127.0.0.1]:${String(port)} ${(await readFile(`${hostKey}.pub`, "utf8")).trim()}\n`,
    { mode: 0o600 },
  );
  const strangers = join(root, "known_hosts_empty");
  await writeFile(strangers, "", { mode: 0o600 });
  const config = join(root, "ssh_config");
  await writeFile(
    config,
    [
      `Host ${sshStrangerAlias}`,
      "  HostName 127.0.0.1",
      `  Port ${String(port)}`,
      `  UserKnownHostsFile "${strangers}"`,
      `Host ${sshMachineAlias}`,
      "  HostName 127.0.0.1",
      `  Port ${String(port)}`,
      "Host *",
      `  User ${userInfo().username}`,
      `  IdentityFile "${clientKey}"`,
      "  IdentitiesOnly yes",
      "  IdentityAgent none",
      `  UserKnownHostsFile "${knownHosts}"`,
      "  GlobalKnownHostsFile /dev/null",
      "  StrictHostKeyChecking yes",
      "  UpdateHostKeys no",
      "  PasswordAuthentication no",
      "  KbdInteractiveAuthentication no",
      "  ControlMaster no",
      "  ControlPath none",
      "  ForwardAgent no",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  const run = (command: string) =>
    sh([ssh, "-F", config, "-T", "-o", "BatchMode=yes", "--", sshMachineAlias, command]);
  const stopHost = async () => {
    const inside = relative(root, stateDir);
    if (inside.startsWith("..")) throw Error("The remote state is outside the fixture");
    const publication = await readInstancePublication(stateDir).catch(() => null);
    if (publication === null) return;
    try {
      process.kill(publication.pid, "SIGTERM");
    } catch {
      return;
    }
    if (!(await gone(publication.pid, 20_000))) process.kill(publication.pid, "SIGKILL");
  };
  let stopping: Promise<void> | null = null;
  return {
    root,
    home,
    config,
    knownHosts,
    alias: sshMachineAlias,
    stranger: sshStrangerAlias,
    port,
    stateDir,
    run,
    stopHost,
    stop() {
      stopping ??= (async () => {
        try {
          await stopHost();
        } finally {
          daemon.kill();
          await daemon.exited;
          await rm(root, { recursive: true, force: true });
        }
      })();
      return stopping;
    },
  };
}

export async function fixtureRelease(
  prefix: string,
  version: string,
  launcher: readonly string[],
): Promise<string> {
  const directory = join(prefix, "releases", version);
  await mkdir(join(directory, "web"), { recursive: true });
  await writeFile(
    join(directory, "kraka"),
    `#!/bin/sh\nexec ${launcher.map((part) => `'${part.replace(/'/g, "'\\''")}'`).join(" ")} "$@"\n`,
  );
  await chmod(join(directory, "kraka"), 0o755);
  await writeFile(join(directory, "active.json"), `${JSON.stringify({ version })}\n`);
  await writeFile(join(directory, "web", "index.html"), "<!doctype html><title>Kraka</title>");
  await sh(["ln", "-sfn", `releases/${version}`, join(prefix, "bin")]);
  return directory;
}
