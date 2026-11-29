import { test, expect } from "bun:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";

test.skipIf(process.platform !== "darwin")(
  "repair reloads only after launchd has removed the previous registration",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "kraka-launchd-"));
    try {
      // Model a manager which accepts bootout immediately and finishes on its second readback.
      await writeFile(
        join(dir, "launchctl"),
        `#!/bin/sh
set -eu
state="$KRAKA_LAUNCHD_CASE/manager-state"
file="$KRAKA_LAUNCHD_CASE/Library/LaunchAgents/com.kraka.daemon.plist"
case "$1" in
  print)
    case "$(cat "$state" 2>/dev/null || true)" in
      stopping) echo removing > "$state" ;;
      removing) rm "$state" ;;
    esac
    if test -f "$state"; then
      echo "path = $file"
    else
      echo 'Could not find service' >&2
      exit 113
    fi ;;
  bootstrap)
    if test -f "$state"; then echo 'bootstrap while unloading' >> "$KRAKA_LAUNCHD_CASE/events"; exit 5; fi
    echo running > "$state"; echo bootstrap >> "$KRAKA_LAUNCHD_CASE/events" ;;
  bootout) echo stopping > "$state"; echo bootout >> "$KRAKA_LAUNCHD_CASE/events" ;;
  *) exit 64 ;;
esac
`,
        { mode: 0o755 },
      );
      const adapter = join(import.meta.dir, "native.ts");
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          `
      import { mock } from "bun:test";
      import os from "node:os";
      const root = process.env.KRAKA_LAUNCHD_CASE;
      mock.module("node:os", () => ({...os, homedir: () => root}));
      const {unixService} = await import(${JSON.stringify(adapter)});
      const service=unixService({root,stateDirectory:root+"/state",launcher:root+"/kraka"});
      await service.install();await service.damage();await service.repair();
      console.log(JSON.stringify(await service.inspect()));await service.remove();
    `,
        ],
        {
          env: {
            ...process.env,
            KRAKA_LAUNCHD_CASE: dir,
            PATH: dir + delimiter + process.env.PATH,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const [code, out, err] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      const events = await readFile(join(dir, "events"), "utf8");
      expect({ code, err, events }).toEqual({
        code: 0,
        err: "",
        events: "bootstrap\nbootout\nbootstrap\nbootout\n",
      });
      expect(JSON.parse(out)).toMatchObject({ kind: "owned", valid: true });
      expect(await Bun.file(join(dir, "manager-state")).exists()).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  30000,
);
