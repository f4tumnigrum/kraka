import { expect, test } from "bun:test";
import { type Catalog, Refusal } from "@kraka/interface-core";
import { sampleProjects } from "../src/dev/sample-projects";
import type { Timers } from "../src/dev/sample-thread";
import { Store } from "../src/lib/store";

function clock() {
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  let time = 0;
  let serial = 0;
  const timers: Timers = {
    set: (run, ms) => {
      serial += 1;
      waiting.set(serial, { at: time + ms, run });
      return serial;
    },
    clear: (handle) => {
      waiting.delete(handle as number);
    },
  };
  const advance = (ms: number): void => {
    const end = time + ms;
    for (;;) {
      let next: [number, { readonly at: number; readonly run: () => void }] | null = null;
      for (const entry of waiting) if (next === null || entry[1].at < next[1].at) next = entry;
      if (next === null || next[1].at > end) break;
      waiting.delete(next[0]);
      time = next[1].at;
      next[1].run();
    }
    time = end;
  };
  return { timers, advance };
}

function world(access: "full" | "limited" = "full") {
  const time = clock();
  const catalog = new Store<Catalog>({
    projects: [
      {
        id: "p-atlas",
        name: "atlas",
        root: "/srv/example/atlas",
        repository: true,
        scratch: false,
      },
    ],
    executors: [],
  });
  const threads = new Map([
    ["t1", "p-atlas"],
    ["t2", "p-atlas"],
  ]);
  let serial = 0;
  const projects = sampleProjects({
    catalog,
    timers: time.timers,
    access,
    nextId: () => {
      serial += 1;
      return `p-${String(serial)}`;
    },
    threadsOf: (projectId) => [...threads].filter(([, id]) => id === projectId).map(([id]) => id),
    removeThread: (threadId) => {
      threads.delete(threadId);
    },
  });
  const settle = async <T>(promise: Promise<T>): Promise<T> => {
    time.advance(10_000);
    return promise;
  };
  return { projects, catalog, threads, advance: time.advance, settle };
}

async function refused(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Refusal) return error.key;
    throw error;
  }
  throw Error("expected a refusal");
}

test("the sample host lists folders and reports missing, unreadable and private paths", async () => {
  const { projects, settle } = world();
  const code = await settle(projects.browse("/Users/ada/code"));
  expect(code.kind === "listed" && code.entries.map((entry) => entry.name)).toContain("kraka");
  const srv = await settle(projects.browse("/srv/example"));
  expect(srv.kind === "listed" && srv.entries.find((entry) => entry.name === "atlas")).toEqual({
    name: "atlas",
    hidden: false,
    git: true,
    projectId: "p-atlas",
  });
  expect(await settle(projects.browse("/Users/ada/new/deep"))).toEqual({
    kind: "missing",
    path: "/Users/ada/new/deep",
    nearest: "/Users/ada",
    remainder: ["new", "deep"],
    creatable: true,
  });
  expect(await settle(projects.browse("/etc"))).toMatchObject({ problem: "unreadable" });
  expect(await settle(projects.browse("/private/kraka"))).toMatchObject({ problem: "private" });
  expect(await settle(projects.browse("/Users/ada/notes.txt"))).toMatchObject({
    problem: "notDirectory",
  });
  expect(await settle(projects.browse("/nowhere/x"))).toMatchObject({ creatable: false });
});

test("adding opens registered folders, adds others and creates missing ones", async () => {
  const { projects, catalog, settle } = world();
  expect(await settle(projects.add("/srv/example/atlas", false))).toEqual({
    projectId: "p-atlas",
    existing: true,
    created: 0,
    relations: [],
  });
  expect(await settle(projects.add("/Users/ada/code/kraka", false))).toMatchObject({
    existing: false,
  });
  expect(catalog.get().projects.at(-1)).toMatchObject({ name: "kraka", repository: true });
  expect(await refused(settle(projects.add("/Users/ada/fresh/app", false)))).toBe(
    "why.addp.missing",
  );
  expect(await settle(projects.add("/Users/ada/fresh/app", true))).toMatchObject({ created: 2 });
  expect(await settle(projects.browse("/Users/ada/fresh"))).toMatchObject({ kind: "listed" });
});

test("a clone progresses, can be cancelled, and a flaky source fails once then succeeds", async () => {
  const { projects, catalog, advance, settle } = world();
  const id = await settle(projects.clone("acme/rocket", "/Users/ada/code/rocket", "rocket"));
  expect(projects.creations.get()[0]?.state.kind).toBe("done");
  expect(catalog.get().projects.at(-1)).toMatchObject({
    id: "p-1",
    root: "/Users/ada/code/rocket",
  });
  expect(id).toBe(projects.creations.get()[0]?.id ?? "");
  const pending = projects.clone("acme/atlas-mobile", "/Users/ada/code/mobile", "atlas-mobile");
  advance(300);
  const second = await pending;
  advance(1_500);
  expect(projects.creations.get().find((held) => held.id === second)?.state).toMatchObject({
    kind: "running",
    stage: "cloning",
  });
  await projects.cancel(second);
  expect(projects.creations.get().find((held) => held.id === second)?.state.kind).toBe("cancelled");
  const flaky = await settle(projects.clone("acme/flaky", "/Users/ada/code/flaky", "flaky"));
  expect(projects.creations.get().find((held) => held.id === flaky)?.state).toEqual({
    kind: "failed",
    stage: "cloning",
    reason: "hostUnreachable",
  });
  const again = await settle(projects.retry(flaky));
  expect(projects.creations.get().find((held) => held.id === again)?.state.kind).toBe("done");
  projects.dismiss(second);
  expect(projects.creations.get().some((held) => held.id === second)).toBe(false);
});

test("lookups find known repositories and refuse unknown ones", async () => {
  const { projects, settle } = world();
  expect(await settle(projects.lookup("acme/rocket"))).toMatchObject({
    kind: "found",
    repository: { owner: "acme", name: "rocket", visibility: "public" },
  });
  expect(await settle(projects.lookup("acme/secret"))).toEqual({
    kind: "unavailable",
    problem: "notVisible",
  });
  const mine = await settle(projects.repositories("ada"));
  expect(mine.kind === "listed" && mine.repositories.map((held) => held.name)).toEqual([
    "dotfiles",
    "kraka-notes",
    "field-guide",
  ]);
});

test("new projects, rename and remove change the catalog", async () => {
  const { projects, catalog, threads, settle } = world();
  const id = await settle(projects.create("/Users/ada/code", "demo", true));
  expect(catalog.get().projects.at(-1)).toMatchObject({ id, name: "demo", repository: true });
  expect(await refused(settle(projects.create("/Users/ada/code", "demo", true)))).toBe(
    "why.creation.existingFile",
  );
  expect(await refused(settle(projects.create("/Users/ada/code", "a/b", true)))).toBe(
    "why.creation.invalidName",
  );
  await settle(projects.rename("p-atlas", "Atlas"));
  expect(catalog.get().projects[0]?.name).toBe("Atlas");
  await settle(projects.rename("p-atlas", null));
  expect(catalog.get().projects[0]?.name).toBe("atlas");
  expect(await settle(projects.conversations("p-atlas"))).toBe(2);
  expect(await refused(settle(projects.remove("p-atlas", 1)))).toBe(
    "err.project.thread_count_changed",
  );
  await settle(projects.remove("p-atlas", 2));
  expect(threads.size).toBe(0);
  expect(catalog.get().projects.some((held) => held.id === "p-atlas")).toBe(false);
});

test("a device limited to its project may not add", async () => {
  const { projects, settle } = world("limited");
  expect(projects.access.get()).toEqual({
    scope: "project",
    add: "limited",
    manage: false,
    administer: false,
  });
  expect(await refused(settle(projects.add("/Users/ada/code", false)))).toBe("why.addp.limited");
});
