import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { EnvironmentStore } from "@kraka/environment";
import { localWriter } from "../../testing/local-writer";

// What the durable writer does at the points a fixture can watch or hold, recorded before those
// points move from the options bag to a probe.

const limit = 30_000;
const nonce = "n".repeat(43);

test(
  "the writer's own origin may open a thread socket only when a browser fixture is set",
  async () => {
    for (const fixture of [false, true]) {
      const f = await localWriter(fixture ? { probe: { browserFixture: () => null } } : undefined);
      try {
        const ask = (headers: Record<string, string>) =>
          fetch(`${f.origin}/ws?nonce=${nonce}`, { headers }).then((response) => response.status);
        // A plain request cannot be upgraded, so an admitted one answers 400 and a refused one 403.
        expect([fixture, await ask({ Origin: f.origin })]).toEqual([fixture, fixture ? 400 : 403]);
        expect([fixture, await ask({ Origin: "http://other.example" })]).toEqual([fixture, 403]);
        expect([fixture, await ask({})]).toEqual([fixture, 400]);
      } finally {
        await f.close();
      }
    }
  },
  limit,
);

test(
  "locked runs before opened, each once, and opened is given the writer's store",
  async () => {
    const seen: string[] = [];
    let store: EnvironmentStore | undefined;
    const f = await localWriter({
      probe: {
        locked: () => void seen.push("locked"),
        opened(opened) {
          seen.push("opened");
          store = opened;
        },
      },
    });
    try {
      expect(seen).toEqual(["locked", "opened"]);
      expect(store?.writer.stateDirectory).toBe(f.directory);
      const commands = await f.commands();
      expect(store?.writer.environmentId as string | undefined).toBe(commands.environmentId);
    } finally {
      await f.close();
    }
  },
  limit,
);

test(
  "committed sees each command and its receipt, and may close the socket instead of answering",
  async () => {
    const seen: string[] = [];
    let disconnect = false;
    const f = await localWriter({
      probe: {
        committed(request, receipt) {
          seen.push(`${request.method} ${receipt.kind}`);
          return disconnect ? "disconnect" : undefined;
        },
      },
    });
    try {
      const project = join(f.directory, "project");
      mkdirSync(project);
      const commands = await f.commands();
      const registered = await commands.send("project.register", { realPath: project });
      expect(registered.kind).toBe("accepted");
      disconnect = true;
      const second = join(f.directory, "second");
      mkdirSync(second);
      expect(await commands.send("project.register", { realPath: second })).toEqual({
        kind: "closed",
        code: 1011,
      });
      expect(seen).toEqual(["project.register accepted", "project.register accepted"]);
    } finally {
      await f.close();
    }
  },
  limit,
);
