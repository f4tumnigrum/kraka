import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { openReceiptReader, openStore, openWriter } from "@kraka/environment";
import {
  AttachmentIdSchema,
  ContentTransferIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
} from "@kraka/protocol";

const limit = 60_000;
const entry = join(import.meta.dir, "../index.ts");
const hour = 3_600_000;

/** Starts the foreground host the way the desktop does, waits until it is ready, and stops it. */
async function runForegroundOnce(stateDirectory: string) {
  const child = Bun.spawn(
    [process.execPath, entry, "desktop-start", "--state-dir", stateDirectory],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const errors = new Response(child.stderr).text();
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let printed = "";
  const expired = setTimeout(() => child.kill(), limit - 10_000);
  try {
    while (!printed.includes('"kind":"ready"')) {
      const { done, value } = await reader.read();
      if (done) throw Error(`The foreground host ended before it was ready: ${await errors}`);
      printed += decoder.decode(value, { stream: true });
    }
    // The desktop stops the host it owns with this line.
    child.stdin.write("stop-owned\n");
    await child.stdin.end();
    expect(await child.exited).toBe(0);
  } finally {
    clearTimeout(expired);
    reader.releaseLock();
    child.kill();
    await child.exited;
  }
}

// The foreground host serves the product's three modes. A writer that starts must put its
// attachment store in order: expire what ran out while it was down, finish an upload whose bytes
// had all arrived, and remove files no row accounts for.
test(
  "a foreground host recovers and sweeps attachments when it starts",
  async () => {
    const directory = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-foreground-")));
    try {
      const lock = await openWriter(
        directory,
        v.parse(HostInstanceIdSchema, crypto.randomUUID()),
        performance.now() + 3000,
      );
      if (lock.kind !== "writer") throw Error(lock.kind);
      const store = openStore(lock.lease);
      const attachments = store.services.attachments;
      const upload = (id: string, now: number) => {
        const opened = attachments.beginUpload({
          id: v.parse(AttachmentIdSchema, id),
          transferId: v.parse(ContentTransferIdSchema, crypto.randomUUID()),
          owner: { kind: "person", principalId: v.parse(PrincipalIdSchema, "owner") },
          target: { kind: "thread", threadId: v.parse(ThreadIdSchema, "thread") },
          byteLength: 4,
          mediaType: "text/plain",
          now,
        });
        if (opened.kind !== "opened") throw Error(`Upload ${opened.kind}`);
        const row = attachments.record(id);
        if (!row?.tempName) throw Error("Missing upload row");
        return join(directory, "attachments", id, row.tempName);
      };
      // An upload that ran out an hour before the writer went down.
      const stale = crypto.randomUUID();
      const stalePath = upload(stale, Date.now() - 2 * hour);
      // An upload whose four bytes all arrived, with the writer gone before it was completed.
      const arrived = crypto.randomUUID();
      const arrivedPath = upload(arrived, Date.now());
      writeFileSync(arrivedPath, "data");
      store.db.run("UPDATE attachments SET data=json_set(data,'$.offsetBytes',4) WHERE id=?", [
        arrived,
      ]);
      // A file that no upload accounts for.
      const orphan = join(directory, "attachments", crypto.randomUUID());
      mkdirSync(orphan);
      writeFileSync(join(orphan, "left.tmp"), "x");
      expect([existsSync(stalePath), existsSync(arrivedPath), existsSync(orphan)]).toEqual([
        true,
        true,
        true,
      ]);
      store.db.close(true);
      lock.close();

      await runForegroundOnce(directory);

      const db = openReceiptReader(directory);
      try {
        const status = (id: string) =>
          db
            .query<{ status: string }, [string]>(
              "SELECT json_extract(data,'$.status') AS status FROM attachments WHERE id=?",
            )
            .get(id)?.status;
        expect({
          stale: status(stale),
          staleFile: existsSync(stalePath),
          arrived: status(arrived),
          arrivedFiles: readdirSync(join(directory, "attachments", arrived)),
          orphan: existsSync(orphan),
        }).toEqual({
          stale: "expired",
          staleFile: false,
          arrived: "complete",
          arrivedFiles: ["1"],
          orphan: false,
        });
      } finally {
        db.close(true);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  limit,
);
