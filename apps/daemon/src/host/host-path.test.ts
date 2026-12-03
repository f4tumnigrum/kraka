import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { loginShellPath, settleHostPath } from "./host-path";

const joined = (...entries: string[]) => entries.join(delimiter);

test("a terminal PATH is remembered so a later start under a minimal PATH still finds user programs", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kraka-host-path-"));
  try {
    const terminal = joined(
      "/Users/someone/.nvm/versions/node/v26/bin",
      "/Users/someone/.local/bin",
      "/usr/bin",
      "relative/bin",
    );
    expect(await settleHostPath(directory, terminal)).toBe(
      joined("/Users/someone/.nvm/versions/node/v26/bin", "/Users/someone/.local/bin", "/usr/bin"),
    );
    expect(statSync(join(directory, "host-path.json")).mode & 0o777).toBe(0o600);
    let shells = 0;
    const login = async () => {
      shells++;
      return joined("/opt/homebrew/bin", "/usr/bin");
    };
    expect(await settleHostPath(directory, joined("/usr/bin", "/bin"), login)).toBe(
      joined(
        "/usr/bin",
        "/bin",
        "/Users/someone/.nvm/versions/node/v26/bin",
        "/Users/someone/.local/bin",
        "/opt/homebrew/bin",
      ),
    );
    expect(await settleHostPath(directory, joined("/usr/bin", "/bin"), login)).toContain(
      "/opt/homebrew/bin",
    );
    expect(shells).toBe(1);
    expect(JSON.parse(readFileSync(join(directory, "host-path.json"), "utf8")).captured).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 10_000);

test("a failed login shell is tried again on the next start", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kraka-host-path-"));
  try {
    let shells = 0;
    const failing = async () => {
      shells++;
      return null;
    };
    expect(await settleHostPath(directory, "/usr/bin", failing)).toBe("/usr/bin");
    expect(await settleHostPath(directory, "/usr/bin", failing)).toBe("/usr/bin");
    expect(shells).toBe(2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 10_000);

test.skipIf(process.platform === "win32")(
  "the login shell PATH is read from the line after the marker, ignoring what startup files print",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "kraka-login-shell-"));
    try {
      const shell = join(directory, "fake-shell");
      writeFileSync(
        shell,
        [
          "#!/bin/sh",
          'echo "welcome from a startup file"',
          'PATH="/fake/login/bin:/usr/bin:/bin"',
          'eval "$4"',
          "",
        ].join("\n"),
      );
      chmodSync(shell, 0o755);
      expect(await loginShellPath(undefined, shell)).toBe("/fake/login/bin:/usr/bin:/bin");
      expect(await loginShellPath(undefined, "fake-shell")).toBeNull();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  10_000,
);
