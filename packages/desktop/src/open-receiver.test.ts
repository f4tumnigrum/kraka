import { afterAll, beforeAll, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DesktopOpenRequestIdSchema,
  EnvironmentIdSchema,
  ProjectIdSchema,
  ProjectSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  desktopOpenReceiver,
  matchOpenProject,
  type OpenProject,
  type ProjectOpened,
} from "./open-receiver";

const environmentId = v.parse(EnvironmentIdSchema, "E");
const projectA = v.parse(ProjectIdSchema, "project-a"),
  projectB = v.parse(ProjectIdSchema, "project-b");
const requestId = (n: number) =>
  v.parse(DesktopOpenRequestIdSchema, `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
let root: string, A: string, B: string, inner: string;
let projects: OpenProject[];
// Both clones report the one origin they were cloned from.
const origin = { host: "git.example.test", port: null, path: "team/seed" };
const project = (id: string, realPath: string) =>
  v.parse(ProjectSchema, {
    id,
    environmentId,
    version: "1",
    root: {
      directoryId: "d-" + id,
      generation: "1",
      realPath,
      repository: origin,
      origin,
      relativeToCheckout: "",
    },
  });
beforeAll(async () => {
  root = realpathSync.native(await mkdtemp(join(tmpdir(), "kraka-open-unit-")));
  A = join(root, "A");
  B = join(root, "B");
  inner = join(B, "packages", "app");
  await mkdir(A);
  await mkdir(inner, { recursive: true });
  await writeFile(join(root, "file"), "");
  projects = [project("project-a", A), project("project-b", B)];
}, 30000);
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
}, 30000);

function receiver(visible: () => readonly OpenProject[] | null = () => projects) {
  const opened: ProjectOpened[] = [];
  let hold: Promise<void> | undefined;
  const handler = desktopOpenReceiver({
    projects: async () => visible(),
    async accept(event) {
      opened.push(event);
      await hold;
    },
  });
  return {
    opened,
    holdAccept() {
      const gate = Promise.withResolvers<void>();
      hold = gate.promise;
      return gate;
    },
    open: (n: number, directory: string) =>
      handler.handle({ kind: "desktop.open", requestId: requestId(n), directory }),
    handle: handler.handle,
  };
}

test("two clones with the same origin open different physical projects", async () => {
  expect(projects[0]?.root).toMatchObject({ origin, repository: origin });
  expect(projects[1]?.root).toMatchObject({ origin, repository: origin });
  const r = receiver();
  expect(await r.open(1, B)).toEqual({
    kind: "opened",
    requestId: requestId(1),
    environmentId,
    projectId: projectB,
  });
  expect(await r.open(2, A)).toMatchObject({ kind: "opened", projectId: "project-a" });
  // A directory inside a checkout belongs to that checkout's registered root.
  expect(await r.open(3, inner)).toMatchObject({ kind: "opened", projectId: "project-b" });
  expect(r.opened).toEqual([
    { requestId: requestId(1), environmentId, projectId: projectB, root: B },
    { requestId: requestId(2), environmentId, projectId: projectA, root: A },
    { requestId: requestId(3), environmentId, projectId: projectB, root: B },
  ]);
  if (process.platform !== "win32") {
    // The request names the checkout by any path. The match uses the directory behind the links.
    const alias = join(root, "alias");
    await symlink(B, alias);
    expect(await r.open(4, alias)).toMatchObject({ kind: "opened", projectId: "project-b" });
  }
}, 30000);

test("retrying a local request focuses the project once", async () => {
  const r = receiver();
  const gate = r.holdAccept();
  // The same bytes arrive again while the window is still accepting the first copy.
  const first = r.open(1, B),
    concurrent = r.open(1, B);
  gate.resolve();
  const reply = await first;
  expect(reply).toMatchObject({ kind: "opened", requestId: requestId(1), projectId: "project-b" });
  expect(await concurrent).toEqual(reply);
  // A resubmission after the reply was lost gets the same reply and no second window event.
  expect(await r.open(1, B)).toEqual(reply);
  expect(r.opened).toHaveLength(1);
  // The same ID may not name another directory, and that refusal reaches no window.
  expect(await r.open(1, A)).toEqual({
    kind: "refused",
    requestId: requestId(1),
    reason: "requestIdConflict",
  });
  expect(r.opened).toHaveLength(1);
  // A new invocation has a new ID and is a new open.
  expect(await r.open(2, B)).toMatchObject({ kind: "opened", requestId: requestId(2) });
  expect(r.opened).toHaveLength(2);
}, 30000);

test("an unregistered, ambiguous, missing or malformed target is refused without a window event", async () => {
  const r = receiver();
  const refusal = async (n: number, directory: string) => {
    const reply = await r.open(n, directory);
    return reply.kind === "refused" ? reply.reason : reply.kind;
  };
  expect(await refusal(1, root)).toBe("unregistered");
  expect(await refusal(2, join(root, "absent"))).toBe("notDirectory");
  expect(await refusal(3, join(root, "file"))).toBe("notDirectory");
  // A network address is another input type. It never reaches the directory lookup.
  for (const [n, directory] of [
    [4, "https://git.example.test/team/seed"],
    [5, "kraka://thread/E/T"],
    [6, "B"],
  ] as const)
    expect(await r.open(n, directory)).toEqual({
      kind: "refused",
      requestId: requestId(n),
      reason: "invalidRequest",
    });
  expect(await r.handle({ kind: "desktop.open", requestId: "not-a-uuid", directory: B })).toEqual({
    kind: "refused",
    requestId: null,
    reason: "invalidRequest",
  });
  expect(
    await r.handle({ kind: "desktop.open", requestId: requestId(7), directory: B, extra: 1 }),
  ).toMatchObject({ kind: "refused", reason: "invalidRequest" });
  expect(r.opened).toEqual([]);

  // Two roots above the directory and none at it: nothing chooses between them.
  expect(matchOpenProject(inner, [project("outer", root), project("b", B)])).toEqual({
    kind: "ambiguous",
  });
  expect(matchOpenProject(B, [project("outer", root), project("b", B)])).toMatchObject({
    kind: "matched",
    root: B,
  });
  expect(
    matchOpenProject(B, [{ id: v.parse(ProjectIdSchema, "rootless"), environmentId }]),
  ).toEqual({ kind: "unregistered" });
  const nested = receiver(() => [project("outer", root), project("b", B)]);
  expect(await nested.open(8, inner)).toMatchObject({ kind: "refused", reason: "ambiguous" });
  const offline = receiver(() => null);
  expect(await offline.open(9, B)).toMatchObject({
    kind: "refused",
    reason: "environmentUnavailable",
  });
  const noWindow = desktopOpenReceiver({
    projects: async () => projects,
    accept: () => Promise.reject(Error("closed")),
  });
  expect(
    await noWindow.handle({ kind: "desktop.open", requestId: requestId(10), directory: B }),
  ).toMatchObject({ kind: "refused", reason: "windowUnavailable" });
}, 30000);
