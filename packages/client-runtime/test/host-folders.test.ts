import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  CommandIdSchema,
  ProjectSchema,
  type CommandReceipt,
  type ProjectCreation,
} from "@kraka/protocol";
import { workspaceFiles } from "../src/workspace-files";

function port(answer: (method: string, payload: unknown, commandId: string) => CommandReceipt) {
  let next = 0;
  const calls: { method: string; payload: unknown }[] = [];
  return {
    calls,
    files: workspaceFiles({
      request: async (method, payload, commandId) => {
        calls.push({ method, payload });
        return answer(method, payload, commandId);
      },
      commandId: () =>
        v.parse(CommandIdSchema, `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}`),
      encode: (text) => new TextEncoder().encode(text),
      sha256: async () => "",
    }),
  };
}

test("an older daemon's host listing reads as the newer shape", async () => {
  const { files, calls } = port((_method, _payload, commandId) => ({
    kind: "accepted",
    commandId: v.parse(CommandIdSchema, commandId),
    result: {
      kind: "directoryListed",
      directory: { entries: [{ name: ".config", kind: "directory" }], next: null },
    },
  }));
  const reply = await files.browseHost("/home/me", { directoriesOnly: true, prefix: "." });
  expect(calls).toEqual([
    {
      method: "host.listDirectory",
      payload: { directory: "/home/me", after: null, directoriesOnly: true, prefix: "." },
    },
  ]);
  expect(reply).toMatchObject({
    kind: "result",
    value: {
      kind: "listed",
      path: "/home/me",
      entries: [{ name: ".config", kind: "directory", hidden: true, projectId: null, git: false }],
    },
  });
});

test("following a creation yields each new state until it settles", async () => {
  const project = v.parse(ProjectSchema, { id: "p", environmentId: "e", version: "1" });
  const operationId = v.parse(CommandIdSchema, "00000000-0000-4000-8000-0000000000aa");
  const states: ProjectCreation[] = [
    { operationId, operation: "clone", sequence: 0, state: { kind: "queued" } },
    {
      operationId,
      operation: "clone",
      sequence: 1,
      state: { kind: "started", stage: "cloning", progress: null },
    },
    { operationId, operation: "clone", sequence: 2, state: { kind: "completed", project } },
  ];
  const { files, calls } = port((_method, _payload, commandId) => ({
    kind: "accepted",
    commandId: v.parse(CommandIdSchema, commandId),
    result: {
      kind: "projectCreation",
      creation: states[Math.min(calls.length - 1, 2)] as ProjectCreation,
    },
  }));
  const seen: number[] = [];
  for await (const reply of files.followCreation(operationId))
    if (reply.kind === "result") seen.push(reply.value.sequence);
  expect(seen).toEqual([0, 1, 2]);
  expect(calls.map((call) => (call.payload as { after: number | null }).after)).toEqual([
    null,
    0,
    1,
  ]);
});
