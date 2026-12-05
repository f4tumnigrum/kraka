import { expect, test } from "bun:test";
import type { WorkProject } from "../work/work";
import { folderSuggestions, suggestionMatches } from "./folder-suggestions";

const folder = (
  path: string,
  usedAt: number,
  extra: { projectId?: string; exists?: boolean } = {},
) => ({
  path,
  usedAt,
  families: ["codex" as const],
  projectId: extra.projectId ?? null,
  exists: extra.exists ?? true,
});

const projects: readonly WorkProject[] = [
  { id: "p", name: "atlas", root: "/Users/ada/code/atlas", repository: true, scratch: false },
  { id: "s", name: "scratch", root: null, repository: false, scratch: true },
];

test("recent folders skip projects, missing folders and repeats, newest first", () => {
  const found = folderSuggestions(
    {
      home: "/Users/ada",
      separator: "/",
      folders: [
        folder("/Users/ada/code/harbor", 10),
        folder("/Users/ada/code/atlas/", 30),
        folder("/Users/ada/notes", 20),
        folder("/Users/ada/code/harbor/", 5),
        folder("/Users/ada/gone", 40, { exists: false }),
        folder("/Users/ada/kept", 50, { projectId: "p" }),
        folder("/Users/ada/removed", 45, { projectId: "old" }),
        folder("/srv/tide", 1),
      ],
    },
    projects,
  );
  expect(found.map((held) => [held.name, held.place])).toEqual([
    ["removed", "~"],
    ["notes", "~"],
    ["harbor", "~/code"],
    ["tide", "/srv"],
  ]);
  expect(
    folderSuggestions(
      { home: "/", separator: "/", folders: [folder("/a", 1), folder("/b", 2)] },
      [],
      1,
    ),
  ).toHaveLength(1);
});

test("windows folders compare without case", () => {
  const found = folderSuggestions(
    {
      home: "C:\\Users\\ada",
      separator: "\\",
      folders: [folder("c:\\users\\ada\\code\\atlas", 1)],
    },
    [
      {
        id: "p",
        name: "atlas",
        root: "C:\\Users\\ada\\code\\atlas",
        repository: false,
        scratch: false,
      },
    ],
  );
  expect(found).toEqual([]);
});

test("a filter matches the name or the place", () => {
  const [one] = folderSuggestions(
    { home: "/Users/ada", separator: "/", folders: [folder("/Users/ada/code/harbor", 1)] },
    [],
  );
  if (one === undefined) throw Error("missing");
  expect(suggestionMatches(one, "harb")).toBe(true);
  expect(suggestionMatches(one, "code")).toBe(true);
  expect(suggestionMatches(one, "tide")).toBe(false);
});
