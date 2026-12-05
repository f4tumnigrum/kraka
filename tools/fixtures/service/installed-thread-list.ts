import * as v from "valibot";
import { acceptFirstInput, openStore, openWriter } from "@kraka/environment";
import { CommandIdSchema, HostInstanceIdSchema } from "@kraka/protocol";
import { openAccessHost } from "@kraka/daemon/testing";
import { disposableRelease, type hostRelease, startInstalled } from "../common/installed";
import { seed } from "./service-client";

export async function withInstalledThreads(
  artifact: Awaited<ReturnType<typeof hostRelease>>,
  extra: number,
  run: (f: {
    environmentId: string;
    projectId: string;
    threadId: string;
    endpoint: string;
    deviceDirectory: string;
    daemonLog(): string;
    cli(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
  }) => Promise<void>,
) {
  await disposableRelease(artifact, async (site, dir) => {
    const seeded = await seed(dir, site.bin);
    if (extra > 0) {
      const lock = await openWriter(
        seeded.site.state,
        v.parse(HostInstanceIdSchema, crypto.randomUUID()),
        performance.now() + 10000,
      );
      if (lock.kind !== "writer") throw Error("Thread seed lost its writer lock");
      try {
        const store = openStore(lock.lease);
        const access = await openAccessHost(seeded.site.state);
        try {
          const actor = {
            id: seeded.principal.id,
            environmentId: seeded.identity.id,
            allows: () => true,
          };
          for (let index = 1; index <= extra; index++) {
            const receipt = acceptFirstInput({
              transaction: store,
              verifiedActor: actor,
              commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
              threadStart: {
                projectId: seeded.projectId,
                worktreeId: null,
                content: { text: `seeded thread ${index}`, references: [], attachments: [] },
              },
            });
            if (receipt.kind !== "accepted" || receipt.result.kind !== "threadStarted")
              throw Error("Could not seed a thread");
            access.store.provisionThread(receipt.result.threadId, seeded.projectId);
          }
        } finally {
          access.close();
          store.db.close(true);
        }
      } finally {
        lock.close();
      }
    }
    const daemon = startInstalled(seeded.site, "--print-pairing");
    try {
      const publication = await daemon.ready();
      await run({
        environmentId: seeded.identity.id,
        projectId: seeded.projectId,
        threadId: seeded.threadId,
        endpoint: new URL(publication.endpoint.replace(/^ws/, "http")).origin,
        deviceDirectory: seeded.site.client,
        daemonLog: () => daemon.stderrTail(),
        async cli(...args) {
          const child = Bun.spawn([seeded.site.bin, ...args], {
            cwd: seeded.site.cwd,
            env: seeded.site.env,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
            timeout: 30000,
          });
          const [code, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
          ]);
          if (child.signalCode)
            throw Error(
              `Installed kraka ${args.slice(0, 2).join(" ")} did not exit within 30000 ms: ${stderr}; daemon stderr tail: ${daemon.stderrTail()}`,
            );
          return { code, stdout, stderr };
        },
      });
    } finally {
      await daemon.close();
    }
  });
}
