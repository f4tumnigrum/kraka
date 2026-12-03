import {
  type AddedProject,
  type ProjectRelation,
  type Catalog,
  type Creation,
  type CreationState,
  type FolderEntry,
  type FolderListing,
  type ProjectAccess,
  Refusal,
  type RepositorySummary,
  type WorkProject,
  childOf,
  lastSegmentOf,
  nameProblem,
  normalPath,
  parentOf,
  repositoryReference,
  type RecentFolder,
  type RecentFolders,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import type { ProjectsClient } from "../platform/contract";
import type { Timers } from "./sample-thread";

export type SampleAccess = "full" | "limited";

export interface SampleProjectsOptions {
  readonly catalog: Store<Catalog>;
  readonly timers: Timers;
  readonly access: SampleAccess;
  readonly nextId: () => string;
  readonly threadsOf: (projectId: string) => readonly string[];
  readonly removeThread: (threadId: string) => void;
  readonly folders?: boolean;
}

const home = "/Users/ada";
const minute = 60_000;
const day = 24 * 60 * minute;

interface Node {
  readonly git: boolean;
  readonly hidden: boolean;
}

const seedFolders: readonly (readonly [string, boolean?])[] = [
  ["/Users"],
  ["/Users/ada"],
  ["/Users/ada/.config"],
  ["/Users/ada/.config/kraka"],
  ["/Users/ada/.ssh"],
  ["/Users/ada/code"],
  ["/Users/ada/code/kraka", true],
  ["/Users/ada/code/kraka/apps"],
  ["/Users/ada/code/kraka/packages"],
  ["/Users/ada/code/kraka/.github"],
  ["/Users/ada/code/rocket-site", true],
  ["/Users/ada/code/rocket-site/src"],
  ["/Users/ada/code/playground"],
  ["/Users/ada/code/clients"],
  ["/Users/ada/code/clients/northwind", true],
  ["/Users/ada/code/clients/contoso"],
  ["/Users/ada/code/clients/contoso-archive", true],
  ["/Users/ada/code/clients/contoso-archive/quarterly-migration-of-the-legacy-billing-platform"],
  [
    "/Users/ada/code/clients/contoso-archive/quarterly-migration-of-the-legacy-billing-platform/customer-statements-and-reconciliation",
  ],
  ["/Users/ada/code/Café-menu"],
  ["/Users/ada/code/prototypes"],
  ["/Users/ada/code/projects-2024"],
  ["/Users/ada/Documents"],
  ["/Users/ada/Documents/notes"],
  ["/Users/ada/Documents/reports"],
  ["/Users/ada/Desktop"],
  ["/Users/ada/Downloads"],
  ["/srv"],
  ["/srv/example"],
  ["/srv/example/atlas", true],
  ["/srv/example/harbor", true],
  ["/srv/example/field-notes"],
  ["/srv/example/tidepool", true],
  ["/srv/example/sandbox", true],
  ["/srv/backups"],
  ["/etc"],
  ["/private"],
  ["/private/kraka"],
];

const files = new Set([
  "/Users/ada/notes.txt",
  "/Users/ada/code/README.md",
  "/srv/example/LICENSE",
]);
const unreadable = new Set(["/etc", "/Users/ada/.ssh"]);
const privateFolders = new Set(["/private/kraka"]);
const writable = ["/Users/ada", "/srv"];

const pushed = (days: number) => Date.UTC(2026, 10, 30) - days * day;

const known: readonly (RepositorySummary & { readonly mine: boolean })[] = [
  repository(
    "acme",
    "rocket",
    "A tiny static site generator with no configuration",
    "public",
    1,
    false,
  ),
  repository("acme", "atlas-mobile", "Atlas for phones", "private", 3, false),
  repository("acme", "flaky", "Clones fail the first time, to show retrying", "public", 12, false),
  repository("ada-l", "dotfiles", "Shell and editor settings", "private", 0.2, true),
  repository("ada-l", "kraka-notes", "Notes and sketches for Kraka", "public", 2, true),
  repository("ada-l", "field-guide", null, "public", 9, true),
  repository("northwind", "ledger", "Internal bookkeeping service", "internal", 5, true),
  repository("northwind", "design-tokens", "Colours, type and spacing", "internal", 21, true),
];

function repository(
  owner: string,
  name: string,
  description: string | null,
  visibility: RepositorySummary["visibility"],
  days: number,
  mine: boolean,
): RepositorySummary & { readonly mine: boolean } {
  return {
    host: "github.com",
    owner,
    name,
    description,
    visibility,
    defaultBranch: name === "ledger" ? "trunk" : "main",
    pushedAt: pushed(days),
    source: `https://github.com/${owner}/${name}.git`,
    mine,
  };
}

function refuse(key: string, args: Readonly<Record<string, string | number>> = {}): never {
  throw new Refusal(key, args);
}

export function sampleProjects(options: SampleProjectsOptions): ProjectsClient {
  const { catalog, timers } = options;
  const tree = new Map<string, Node>();
  for (const [path, git = false] of seedFolders)
    tree.set(path, { git, hidden: lastSegmentOf(path, "/").startsWith(".") });
  const creations = new Store<readonly Creation[]>([]);
  const attempts = new Map<string, number>();
  const running = new Map<string, unknown>();
  const requests = new Map<
    string,
    { readonly source: string; readonly destination: string; readonly name: string }
  >();

  const accessOf = (): ProjectAccess => ({
    scope: options.access === "full" ? "environment" : "project",
    add: options.access === "full" ? null : "limited",
    manage: options.access === "full",
    administer: options.access === "full",
  });
  const access = new Store<ProjectAccess>(accessOf());

  const later = <T>(ms: number, run: () => T): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      timers.set(() => {
        try {
          resolve(run());
        } catch (error) {
          reject(error);
        }
      }, ms);
    });

  const projectAt = (path: string): string | null =>
    catalog.get().projects.find((project) => project.root === path)?.id ?? null;

  const childrenOf = (path: string): FolderEntry[] => {
    const prefix = path === "/" ? "/" : `${path}/`;
    const entries: FolderEntry[] = [];
    for (const [key, node] of tree) {
      if (!key.startsWith(prefix) || key === path) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) continue;
      entries.push({ name: rest, hidden: node.hidden, git: node.git, projectId: projectAt(key) });
    }
    return entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  };

  const creatableAt = (path: string): boolean =>
    writable.some((root) => path === root || path.startsWith(`${root}/`));

  const listing = (raw: string): FolderListing => {
    const path = normalPath(raw, "/");
    if (path === null) return { kind: "refused", path: raw, problem: "invalid" };
    if (files.has(path)) return { kind: "refused", path, problem: "notDirectory" };
    if (privateFolders.has(path)) return { kind: "refused", path, problem: "private" };
    if (unreadable.has(path)) return { kind: "refused", path, problem: "unreadable" };
    if (path === "/" || tree.has(path))
      return { kind: "listed", path, projectId: projectAt(path), entries: childrenOf(path) };
    let nearest: string | null = parentOf(path, "/");
    const remainder = [lastSegmentOf(path, "/")];
    while (nearest !== null && nearest !== "/" && !tree.has(nearest)) {
      remainder.unshift(lastSegmentOf(nearest, "/"));
      nearest = parentOf(nearest, "/");
    }
    const blocked = nearest !== null && (files.has(nearest) || unreadable.has(nearest));
    return {
      kind: "missing",
      path,
      nearest,
      remainder,
      creatable: !blocked && nearest !== null && creatableAt(nearest),
    };
  };

  const makeFolders = (path: string, git: boolean): void => {
    let at: string | null = path;
    const made: string[] = [];
    while (at !== null && at !== "/" && !tree.has(at)) {
      made.unshift(at);
      at = parentOf(at, "/");
    }
    for (const folder of made)
      tree.set(folder, {
        git: git && folder === path,
        hidden: lastSegmentOf(folder, "/").startsWith("."),
      });
    const held = tree.get(path);
    if (held !== undefined && git && !held.git) tree.set(path, { ...held, git: true });
  };

  const register = (path: string): string => {
    const id = options.nextId();
    const project: WorkProject = {
      id,
      name: lastSegmentOf(path, "/"),
      root: path,
      repository: tree.get(path)?.git ?? false,
      scratch: false,
    };
    catalog.set({ ...catalog.get(), projects: [...catalog.get().projects, project] });
    return id;
  };

  const relationsOf = (path: string): ProjectRelation[] =>
    catalog.get().projects.flatMap((known): ProjectRelation[] => {
      const root = known.root;
      if (known.scratch || root === null || root === path) return [];
      if (path.startsWith(`${root}/`)) return [{ kind: "inside", projectId: known.id, path: root }];
      if (root.startsWith(`${path}/`))
        return [{ kind: "contains", projectId: known.id, path: root }];
      return [];
    });

  const guard = (): void => {
    if (options.access !== "full") refuse("why.addp.limited");
  };

  const put = (id: string, state: CreationState): void => {
    creations.set(
      creations.get().map((creation) => (creation.id === id ? { ...creation, state } : creation)),
    );
  };

  const steps = (id: string, flaky: boolean): readonly (readonly [number, () => void])[] => {
    const phases: (readonly [number, () => void])[] = [
      [500, () => put(id, { kind: "running", stage: "validating", phase: null, percent: null })],
    ];
    for (const [phase, top] of [
      ["Counting objects", 100],
      ["Receiving objects", flaky ? 60 : 100],
      ["Resolving deltas", 100],
    ] as const) {
      if (flaky && phase === "Resolving deltas") break;
      for (let percent = 0; percent <= top; percent += phase === "Receiving objects" ? 6 : 25)
        phases.push([
          phase === "Receiving objects" ? 160 : 90,
          () => put(id, { kind: "running", stage: "cloning", phase, percent }),
        ]);
    }
    if (flaky) {
      phases.push([
        700,
        () => put(id, { kind: "failed", stage: "cloning", reason: "hostUnreachable" }),
      ]);
      return phases;
    }
    phases.push([
      400,
      () => put(id, { kind: "running", stage: "verifying", phase: null, percent: null }),
    ]);
    phases.push([
      500,
      () => put(id, { kind: "running", stage: "registering", phase: null, percent: null }),
    ]);
    return phases;
  };

  const startClone = (source: string, destination: string, name: string): string => {
    const id = crypto.randomUUID();
    requests.set(id, { source, destination, name });
    const count = (attempts.get(source) ?? 0) + 1;
    attempts.set(source, count);
    const flaky = source.includes("flaky") && count === 1;
    creations.set([
      ...creations.get(),
      {
        id,
        kind: "clone",
        name,
        source,
        destination,
        state: { kind: "running", stage: "queued", phase: null, percent: null },
      },
    ]);
    const occupied = listing(destination);
    if (occupied.kind === "listed" && occupied.entries.length > 0) {
      running.set(
        id,
        timers.set(() => {
          put(id, { kind: "failed", stage: "validating", reason: "destinationOccupied" });
        }, 600),
      );
      return id;
    }
    const plan = steps(id, flaky);
    let at = 0;
    const next = (): void => {
      const step = plan[at];
      at += 1;
      if (step === undefined) {
        makeFolders(destination, true);
        const projectId = register(destination);
        put(id, { kind: "done", projectId });
        running.delete(id);
        return;
      }
      running.set(
        id,
        timers.set(() => {
          step[1]();
          const now = creations.get().find((creation) => creation.id === id)?.state;
          if (now?.kind === "failed") {
            running.delete(id);
            return;
          }
          next();
        }, step[0]),
      );
    };
    next();
    return id;
  };

  return {
    access,
    places: () =>
      later(80, () => ({
        separator: "/" as const,
        home,
        places: [
          { kind: "home" as const, path: home },
          { kind: "projectParent" as const, path: "/srv/example" },
          { kind: "projectParent" as const, path: "/Users/ada/code" },
          { kind: "root" as const, path: "/" },
        ],
      })),
    browse: (path) => later(140 + Math.round(Math.random() * 160), () => listing(path)),
    add: (path, create) =>
      later(300, (): AddedProject => {
        guard();
        const found = listing(path);
        if (found.kind === "refused") return refuse(`why.addp.${found.problem}`);
        if (found.kind === "listed") {
          if (found.projectId !== null)
            return { projectId: found.projectId, existing: true, created: 0, relations: [] };
          const relations = relationsOf(found.path);
          return { projectId: register(found.path), existing: false, created: 0, relations };
        }
        if (!create || !found.creatable) return refuse("why.addp.missing");
        makeFolders(found.path, false);
        const relations = relationsOf(found.path);
        return {
          projectId: register(found.path),
          existing: false,
          created: found.remainder.length,
          relations,
        };
      }),
    forge: () => later(200, () => ({ kind: "ready" as const, login: "ada-l" })),
    lookup: (text) =>
      later(450, () => {
        const reference = repositoryReference(text);
        if (reference === null)
          return { kind: "unavailable" as const, problem: "unsupported" as const };
        const found = known.find(
          (held) =>
            held.owner.toLowerCase() === reference.owner.toLowerCase() &&
            held.name.toLowerCase() === reference.name.toLowerCase(),
        );
        if (found === undefined)
          return { kind: "unavailable" as const, problem: "notVisible" as const };
        const { mine: _mine, ...repository } = found;
        return { kind: "found" as const, repository };
      }),
    repositories: (filter) =>
      later(380, () => {
        const wanted = filter.trim().toLowerCase();
        return {
          kind: "listed" as const,
          repositories: known
            .filter((held) => held.mine)
            .filter((held) => `${held.owner}/${held.name}`.toLowerCase().includes(wanted))
            .sort((a, b) => (b.pushedAt ?? 0) - (a.pushedAt ?? 0))
            .map(({ mine: _mine, ...repository }) => repository),
        };
      }),
    clone: (source, destination, name) =>
      later(250, () => {
        guard();
        return startClone(source, destination, name);
      }),
    create: (parent, name, git) =>
      later(700, () => {
        guard();
        const problem = nameProblem(name);
        if (problem !== null) return refuse("why.creation.invalidName");
        const place = listing(parent);
        if (place.kind !== "listed") return refuse("why.creation.parentUnavailable");
        const path = childOf(place.path, name, "/");
        if (tree.has(path) || files.has(path)) return refuse("why.creation.existingFile");
        makeFolders(path, git);
        return register(path);
      }),
    creations,
    cancel: async (creationId) => {
      const held = creations.get().find((creation) => creation.id === creationId);
      if (held === undefined || held.state.kind !== "running") return;
      if (held.state.stage === "verifying" || held.state.stage === "registering") return;
      timers.clear(running.get(creationId));
      running.delete(creationId);
      put(creationId, { kind: "cancelled" });
    },
    retry: (creationId) =>
      later(200, () => {
        const request = requests.get(creationId);
        if (request === undefined) return refuse("err.generic.final");
        creations.set(creations.get().filter((creation) => creation.id !== creationId));
        return startClone(request.source, request.destination, request.name);
      }),
    dismiss: (creationId) => {
      creations.set(creations.get().filter((creation) => creation.id !== creationId));
    },
    rename: (projectId, name) =>
      later(250, () => {
        const project = catalog.get().projects.find((held) => held.id === projectId);
        if (project === undefined) return refuse("err.project.not_active");
        if (project.scratch || project.root === null) return refuse("err.project.scratch_fixed");
        const root = project.root;
        catalog.set({
          ...catalog.get(),
          projects: catalog
            .get()
            .projects.map((held) =>
              held.id === projectId ? { ...held, name: name ?? lastSegmentOf(root, "/") } : held,
            ),
        });
      }),
    conversations: (projectId) => later(200, () => options.threadsOf(projectId).length),
    remove: (projectId, conversations) =>
      later(350, () => {
        const project = catalog.get().projects.find((held) => held.id === projectId);
        if (project === undefined) return refuse("err.project.not_active");
        if (project.scratch) return refuse("err.project.scratch_fixed");
        const threads = options.threadsOf(projectId);
        if (threads.length !== conversations) return refuse("err.project.thread_count_changed");
        for (const thread of threads) options.removeThread(thread);
        catalog.set({
          ...catalog.get(),
          projects: catalog.get().projects.filter((held) => held.id !== projectId),
        });
      }),
    recentFolders: () =>
      later(120, (): RecentFolders => {
        const now = Date.now();
        const hour = 3_600_000;
        const seen = (path: string, ago: number): RecentFolder => ({
          path,
          usedAt: now - ago,
          families: ["claude-code", "codex"],
          projectId: projectAt(path),
          exists: true,
        });
        return {
          home,
          separator: "/",
          folders:
            options.folders === false
              ? []
              : [
                  seen("/Users/ada/code/kraka", 2 * hour),
                  seen("/Users/ada/code/rocket-site", 26 * hour),
                  seen("/Users/ada/code/clients/northwind", 3 * 24 * hour),
                  seen("/srv/example/atlas", 4 * 24 * hour),
                  seen(
                    "/Users/ada/code/clients/contoso-archive/quarterly-migration-of-the-legacy-billing-platform",
                    9 * 24 * hour,
                  ),
                  seen("/Users/ada/code/playground", 12 * 24 * hour),
                  { ...seen("/Users/ada/code/old-spike", 20 * 24 * hour), exists: false },
                ],
        };
      }),
  };
}
