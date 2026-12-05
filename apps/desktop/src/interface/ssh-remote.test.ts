import { afterEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { EnvironmentIdSchema, PairingInviteIdSchema } from "@kraka/protocol";
import type { SshCommand, SshResult } from "../ssh-command";
import { readEnsured, readInvite, readPending, readProbe, sshRemote } from "./ssh-remote";

const cleanup: string[] = [];
afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

const environmentId = v.parse(EnvironmentIdSchema, "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11");
const inviteId = v.parse(PairingInviteIdSchema, "4c1f0a7e-9d3b-4f6a-8e2d-5b7c9a1d3e4f");
const requestId = "9b2e7c1d-3f4a-4b5c-8d6e-7f8091a2b3c4";
const publicKey = "A".repeat(87);

async function scratch() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-ssh-remote-"));
  cleanup.push(dir);
  return dir;
}

function localSh(home: string, path = "/usr/bin:/bin:/usr/sbin:/sbin"): SshCommand {
  return (command, input) =>
    new Promise<SshResult>((resolve) => {
      const child = spawn("sh", ["-c", command], {
        env: { HOME: home, PATH: path },
        stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"],
      });
      if (input !== null && child.stdin !== null) {
        const packer = spawn("tar", ["-czf", "-", "-C", input.path, "."], {
          env: { PATH: path, COPYFILE_DISABLE: "1" },
          stdio: ["ignore", "pipe", "ignore"],
        });
        packer.stdout?.pipe(child.stdin);
      }
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
}

async function fakeKraka(file: string, ensured: string) {
  await writeFile(
    file,
    [
      "#!/bin/sh",
      'case "$1 $2" in',
      `  "ensure --json") echo 'starting'; echo '${ensured}' ;;`,
      `  "device invite") echo '{"inviteId":"${inviteId}","target":{"kind":"environment","environmentId":"${environmentId}"},"expiresAt":1,"identity":{"id":"${environmentId}","publicKey":"${publicKey}","keyVersion":1},"origins":[],"links":[]}' ;;`,
      `  "device pending") echo '[{"inviteId":"${inviteId}","requestId":"${requestId}","confirmationCode":"482913","state":"waiting","label":"x"}]' ;;`,
      '  "device approve") echo "approved $3" >> "$HOME/approved" ;;',
      '  *) echo "unexpected $*" >&2; exit 9 ;;',
      "esac",
      "",
    ].join("\n"),
  );
  await chmod(file, 0o755);
}

const ensuredLine = JSON.stringify({
  kind: "started",
  publication: { pid: 1, environmentId, instanceId: "i", endpoint: "http://127.0.0.1:41234" },
});

test("the probe reports the system, the launcher and its release", () => {
  expect(
    readProbe(
      'system Darwin arm64\nkraka /Users/me/.kraka/bin/kraka\nrelease {"version":"0.1.0"}\n',
    ),
  ).toEqual({
    system: "Darwin arm64",
    os: "darwin",
    arch: "arm64",
    libc: null,
    launcher: "/Users/me/.kraka/bin/kraka",
    version: "0.1.0",
  });
  expect(readProbe("system Linux x86_64\nlibc musl\n")).toEqual({
    system: "Linux x86_64",
    os: "linux",
    arch: "x64",
    libc: "musl",
    launcher: null,
    version: null,
  });
  expect(readProbe("system FreeBSD amd64\n")?.os).toBeNull();
  expect(readProbe("nothing")).toBeNull();
});

test("host, invite and pending answers are read strictly", () => {
  expect(readEnsured(`log line\n${ensuredLine}\n`)).toEqual({ environmentId, port: 41234 });
  expect(
    readEnsured(ensuredLine.replace("http://127.0.0.1:41234", "ws://127.0.0.1:41235/ws")),
  ).toEqual({
    environmentId,
    port: 41235,
  });
  expect(readEnsured(ensuredLine.replace("127.0.0.1", "0.0.0.0"))).toBeNull();
  expect(readEnsured(ensuredLine.replace("http:", "wss:"))).toBeNull();
  expect(readEnsured(ensuredLine.replace("http:", "https:"))).toBeNull();
  expect(readEnsured("{}")).toBeNull();
  const invite = {
    inviteId,
    target: { kind: "environment", environmentId },
    expiresAt: 1,
    identity: { id: environmentId, publicKey, keyVersion: 1 },
    origins: [],
  };
  expect(readInvite(JSON.stringify(invite))).toEqual({
    inviteId,
    identity: { id: environmentId, publicKey, keyVersion: 1 },
  });
  expect(
    readInvite(JSON.stringify({ ...invite, target: { kind: "project", projectId: "p" } })),
  ).toBeNull();
  expect(
    readPending(
      JSON.stringify([
        { inviteId, requestId, confirmationCode: "482913", state: "waiting", label: "x" },
      ]),
    ),
  ).toEqual([{ inviteId, requestId, code: "482913", waiting: true }]);
  expect(readPending(JSON.stringify([{ inviteId, requestId, confirmationCode: "12" }]))).toBeNull();
});

test("SSH failures say whether the host key, the login or the connection failed", async () => {
  const answer =
    (result: SshResult): SshCommand =>
    async () =>
      result;
  expect(
    await sshRemote(
      answer({
        code: 255,
        stdout: "",
        stderr:
          "No ED25519 host key is known for studio and you have requested strict checking.\nHost key verification failed.\n",
      }),
    ).probe(),
  ).toEqual({ ok: false, problem: "hostKey", detail: null });
  expect(
    await sshRemote(
      answer({
        code: 255,
        stdout: "",
        stderr: "@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\n",
      }),
    ).probe(),
  ).toEqual({ ok: false, problem: "hostKeyChanged", detail: null });
  expect(
    await sshRemote(
      answer({ code: 255, stdout: "", stderr: "me@studio: Permission denied (publickey).\n" }),
    ).probe(),
  ).toEqual({ ok: false, problem: "login", detail: null });
  expect(
    await sshRemote(
      answer({
        code: 255,
        stdout: "",
        stderr: "ssh: connect to host studio port 22: Connection refused\n",
      }),
    ).probe(),
  ).toEqual({
    ok: false,
    problem: "ssh",
    detail: "ssh: connect to host studio port 22: Connection refused",
  });
  expect(
    await sshRemote(answer({ code: 127, stdout: "", stderr: "kraka is not installed\n" })).ensure(),
  ).toEqual({ ok: false, problem: "install", detail: null });
  expect(await sshRemote(answer({ code: 0, stdout: "", stderr: "" })).approve("12 34")).toEqual({
    ok: false,
    problem: "other",
    detail: null,
  });
});

test("the remote scripts run in a plain sh: probe, ensure, invite, pending and approve", async () => {
  const home = await scratch();
  const remote = sshRemote(localSh(home));
  const bare = await remote.probe();
  expect(bare.ok && bare.value.launcher).toBeNull();
  expect(await remote.ensure()).toEqual({ ok: false, problem: "install", detail: null });
  await mkdir(join(home, ".kraka", "bin"), { recursive: true });
  await fakeKraka(join(home, ".kraka", "bin", "kraka"), ensuredLine);
  await writeFile(join(home, ".kraka", "bin", "active.json"), '{"version":"0.1.0"}\n');
  const found = await remote.probe();
  expect(found.ok && found.value.launcher).toBe(join(home, ".kraka", "bin", "kraka"));
  expect(found.ok && found.value.version).toBe("0.1.0");
  expect(await remote.ensure()).toEqual({ ok: true, value: { environmentId, port: 41234 } });
  const invited = await remote.invite();
  expect(invited.ok && invited.value.inviteId).toBe(inviteId);
  expect(await remote.pending()).toEqual({
    ok: true,
    value: [{ inviteId, requestId, code: "482913", waiting: true }],
  });
  expect(await remote.approve("482913")).toEqual({ ok: true, value: true });
  expect(await readFile(join(home, "approved"), "utf8")).toBe("approved 482913\n");
});

test("a launcher on the PATH is used when the home has none", async () => {
  const home = await scratch();
  const bin = join(home, "elsewhere");
  await mkdir(bin);
  await fakeKraka(join(bin, "kraka"), ensuredLine);
  const remote = sshRemote(localSh(home, `${bin}:/usr/bin:/bin`));
  const found = await remote.probe();
  expect(found.ok && found.value.launcher).toBe(join(bin, "kraka"));
  expect(found.ok && found.value.version).toBeNull();
  expect((await remote.ensure()).ok).toBe(true);
});

test("installing copies the release into the home's releases and points bin at it", async () => {
  const home = await scratch();
  const release = join(await scratch(), "0.1.0");
  await mkdir(join(release, "interface"), { recursive: true });
  await fakeKraka(join(release, "kraka"), ensuredLine);
  await writeFile(join(release, "active.json"), '{"version":"0.1.0"}\n');
  await writeFile(join(release, "interface", "index.html"), "<!doctype html>");
  const digest = createHash("sha256")
    .update(await readFile(join(release, "kraka")))
    .digest("hex");
  const remote = sshRemote(localSh(home));
  expect(
    await remote.install({ version: "0.1.0", digest: "0".repeat(64), directory: release }),
  ).toEqual({ ok: false, problem: "other", detail: "the release did not arrive intact" });
  expect(await readdir(join(home, ".kraka", "releases"))).toEqual([]);
  expect(await remote.install({ version: "0.1.0", digest, directory: release })).toEqual({
    ok: true,
    value: join(home, ".kraka", "bin", "kraka"),
  });
  expect(await readlink(join(home, ".kraka", "bin"))).toBe("releases/0.1.0");
  expect(
    await readFile(join(home, ".kraka", "releases", "0.1.0", "interface", "index.html"), "utf8"),
  ).toBe("<!doctype html>");
  expect(((await lstat(join(home, ".kraka", "bin", "kraka"))).mode & 0o777).toString(8)).toBe(
    "755",
  );
  const probed = await remote.probe();
  expect(probed.ok && probed.value.version).toBe("0.1.0");
  expect(await remote.install({ version: "0.1.0", digest, directory: release })).toEqual({
    ok: true,
    value: join(home, ".kraka", "bin", "kraka"),
  });
  expect(
    await remote.install({ version: "0.1.0", digest: "1".repeat(64), directory: release }),
  ).toEqual({ ok: false, problem: "other", detail: "the installed release does not match" });
});
