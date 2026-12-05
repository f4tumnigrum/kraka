import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configHosts, knownHostNames, readSshHosts, sshPlaces } from "./ssh-hosts";

const cleanup: string[] = [];
afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

test("config hosts are the plain names of Host lines, never patterns or negations", () => {
  const read = configHosts(
    [
      "# a comment",
      "Host studio garden.lan *.corp !bastion ?ab",
      "  HostName 10.0.0.4",
      "host=render-box",
      'Host "quoted-name"',
      "Match host studio",
      "Include conf.d/*",
      "Host *",
      "  ForwardAgent no",
      "Include ~/.ssh/extra",
    ].join("\n"),
  );
  expect(read.hosts).toEqual(["studio", "garden.lan", "render-box", "quoted-name"]);
  expect(read.includes).toEqual(["conf.d/*", "~/.ssh/extra"]);
});

test("known hosts give their plain names, keep non-standard ports, and skip hashed or marked lines", () => {
  const names = knownHostNames(
    [
      "studio,10.0.0.4 ssh-ed25519 AAAA",
      "[garden.lan]:2222 ssh-ed25519 AAAA",
      "[render-box]:22 ssh-rsa AAAA",
      "|1|c2FsdA==|aGFzaA== ssh-ed25519 AAAA",
      "@cert-authority *.corp ssh-ed25519 AAAA",
      "@revoked old ssh-ed25519 AAAA",
      "*.wild ssh-ed25519 AAAA",
      "!negated ssh-ed25519 AAAA",
      "# comment",
      "",
    ].join("\n"),
  );
  expect(names).toEqual(["studio", "10.0.0.4", "garden.lan:2222", "render-box"]);
});

test("the host list follows includes, puts config names first, and drops duplicates", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kraka-ssh-hosts-"));
  cleanup.push(dir);
  await mkdir(join(dir, "conf.d"));
  const config = join(dir, "config");
  await writeFile(config, "Host studio\nInclude conf.d/*.conf\nInclude missing\n");
  await writeFile(join(dir, "conf.d", "a.conf"), "Host garden\nInclude ../config\n");
  await writeFile(join(dir, "conf.d", "b.txt"), "Host ignored\n");
  const known = join(dir, "known_hosts");
  await writeFile(
    known,
    "zeta ssh-ed25519 AAAA\nstudio ssh-ed25519 AAAA\nalpha ssh-ed25519 AAAA\n",
  );
  expect(
    await readSshHosts({ config, configFlag: config, knownHosts: [known, join(dir, "none")] }, dir),
  ).toEqual(["studio", "garden", "alpha", "zeta"]);
});

test("the SSH places are the user's own unless a test build points elsewhere", () => {
  expect(sshPlaces({}, "/home/me", true)).toEqual({
    config: "/home/me/.ssh/config",
    configFlag: null,
    knownHosts: ["/home/me/.ssh/known_hosts"],
  });
  const env = { KRAKA_SSH_CONFIG: "/fixture/config", KRAKA_SSH_KNOWN_HOSTS: "/fixture/known" };
  expect(sshPlaces(env, "/home/me", true)).toEqual({
    config: "/fixture/config",
    configFlag: "/fixture/config",
    knownHosts: ["/fixture/known"],
  });
  expect(sshPlaces(env, "/home/me", false).configFlag).toBeNull();
});
