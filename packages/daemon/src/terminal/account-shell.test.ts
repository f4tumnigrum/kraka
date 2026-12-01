import { expect, test } from "bun:test";
import { accessSync, constants } from "node:fs";
import { accountShell, databaseShell, passwdShell } from "./account-shell";

const posix = process.platform !== "win32";
const sh = "/bin/sh";

test("SHELL names the terminal shell only when it is a program on this host", () => {
  if (!posix) return;
  const recorded = () => "/bin/does-not-exist";
  expect(accountShell({ SHELL: sh }, recorded)).toBe(sh);
  // Bun's userInfo reports "unknown" without SHELL; neither that nor a relative name is a program.
  for (const SHELL of [undefined, "", "unknown", "sh", "/bin/does-not-exist", "/bin"])
    expect(accountShell({ SHELL }, () => sh)).toBe(sh);
}, 30000);

test("without SHELL the account database decides, and /bin/sh stands in when it cannot", () => {
  if (!posix) return;
  expect(accountShell({}, () => sh)).toBe(sh);
  for (const recorded of [null, "", "unknown", "/bin/does-not-exist"])
    expect(accountShell({}, () => recorded)).toBe(sh);
}, 30000);

test("a passwd table yields the seventh field of the line with this user ID", () => {
  const table = [
    "# local accounts",
    "root:x:0:0:root:/root:/bin/bash",
    "daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin",
    "lee:x:1000:1000:Lee,,,:/home/lee:/usr/bin/zsh",
    "empty:x:1001:1001::/home/empty:",
    "short:x:1002:1002",
  ].join("\n");
  expect(passwdShell(table, 0)).toBe("/bin/bash");
  expect(passwdShell(table, 1000)).toBe("/usr/bin/zsh");
  expect(passwdShell(table, 100)).toBeNull();
  expect(passwdShell(table, 1001)).toBeNull();
  expect(passwdShell(table, 1002)).toBeNull();
}, 30000);

test("the account database returns the shell the host's own tools report for this user", () => {
  if (!posix) return;
  const uid = process.geteuid?.();
  if (uid === undefined) throw Error("Missing effective user ID");
  // macOS: id -P prints the passwd entry with the shell last. Linux: getent prints passwd(5).
  const tool =
    process.platform === "darwin"
      ? ["/usr/bin/id", "-P", String(uid)]
      : ["getent", "passwd", String(uid)];
  const listed = Bun.spawnSync(tool, { timeout: 10000 });
  if (listed.exitCode !== 0) throw Error(`${tool[0]} failed: ${listed.stderr.toString()}`);
  const expected = listed.stdout.toString().trim().split(":").at(-1);
  expect(expected).toMatch(/^\//);
  expect(databaseShell(uid)).toBe(expected ?? "");
  expect(databaseShell(4_000_000_000)).toBeNull();
  const chosen = accountShell({});
  accessSync(chosen, constants.X_OK);
  expect(chosen).not.toBe("unknown");
}, 30000);
