import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { configureLocalOwner } from "../fixtures/common/local-owner";
import { within, withState } from "../fixtures/shared/replay-process";

const member = v.object({
  role: v.picklist(["executor", "worker"]),
  pid: v.pipe(v.number(), v.integer(), v.minValue(1)),
  cleanup: v.string(),
});

test.skipIf(process.platform !== "win32")(
  "killing the writer releases its child, grandchild and their SQLite files",
  async () => {
    await withState(async (dir) => {
      await configureLocalOwner(dir);
      const peers = new Map<string, v.InferOutput<typeof member>>();
      const started = Promise.withResolvers<void>();
      const writer = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "../fixtures/writer/descendant-writer.ts"),
          "writer",
          dir,
        ],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "inherit",
          ipc(message: unknown) {
            const received = v.safeParse(v.object({ peer: member }), message);
            if (!received.success) return;
            const peer = received.output.peer;
            peers.set(peer.role, peer);
            if (peers.size === 2) started.resolve();
          },
        },
      );
      try {
        await within(
          Promise.race([
            started.promise,
            writer.exited.then(() => {
              throw Error("Writer exited before both descendants held their databases");
            }),
          ]),
          15000,
          "Descendant startup",
        );
        // Pin all three OS process handles before killing only the writer.
        const observer = Bun.spawn(
          [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `
        $ErrorActionPreference = 'Stop'
        $owner = [Diagnostics.Process]::GetProcessById(${writer.pid})
        $members = @(${[...peers.values()].map((p) => p.pid).join(",")}) | ForEach-Object { [Diagnostics.Process]::GetProcessById($_) }
        foreach ($p in @($owner) + $members) { $null = $p.Handle }
        $owner.Kill()
        foreach ($p in $members) {
          if (!$p.WaitForExit(10000)) { throw "Descendant $($p.Id) survived the writer" }
        }
      `,
          ],
          { stdin: "ignore", stdout: "ignore", stderr: "pipe" },
        );
        const [code, error] = await Promise.all([
          observer.exited,
          new Response(observer.stderr).text(),
        ]);
        if (code !== 0) throw Error(error);
        await writer.exited;
        await rm(dir, { recursive: true });
        expect(existsSync(dir)).toBe(false);
        peers.clear();
      } finally {
        if (writer.exitCode === null && writer.signalCode === null) writer.kill("SIGKILL");
        await writer.exited;
        for (const peer of peers.values())
          await fetch(peer.cleanup, { signal: AbortSignal.timeout(2000) }).catch(() => {});
      }
    });
  },
  45000,
);
