import {
  type AddBlock,
  type Creation,
  type CreationFailure,
  type CreationState,
  type FolderListing,
  type FolderProblem,
  type ForgeProblem,
  type HostPlaces,
  type RecentFolders,
  noRecentFolders,
  type ProjectAccess,
  type RepositorySummary as ShownRepository,
  Refusal,
  repositoryReference,
} from "@kraka/interface-core";
import {
  EXECUTOR_SETUP_MINOR,
  CommandIdSchema,
  type CommandReceipt,
  type ForgeUnavailableReason,
  type HostDirectory,
  PROJECT_ADDING_MINOR,
  type ProjectCreation,
  ProjectIdSchema,
  ProjectNameSchema,
  type RepositoryReference,
  type RepositorySummary,
} from "@kraka/protocol";
import { Store } from "../../lib/store";
import type { ProjectsClient } from "../contract";
import type { CatalogFeed } from "./catalog-feed";
import type { EnvironmentLink, LinkState } from "./link";
import { refusalOf } from "./refusals";
import {
  minorOf,
  parsed,
  receiptOf,
  refusal,
  requestResult,
  sendableOf,
  sendableSoon,
} from "./work-request";

const connectWait = 15_000;

export interface CreationNote {
  readonly kind: Creation["kind"];
  readonly name: string;
  readonly source: string | null;
  readonly destination: string;
}

export interface CreationNotes {
  readonly read: (environment: string) => Readonly<Record<string, CreationNote>>;
  readonly write: (environment: string, notes: Readonly<Record<string, CreationNote>>) => void;
}

const followWaitMs = 8_000;
const browsePages = 8;
const probeCount = Number.MAX_SAFE_INTEGER;

const forgeProblems: Partial<Record<ForgeUnavailableReason, ForgeProblem>> = {
  notLoggedIn: "notLoggedIn",
  loginExpired: "loginExpired",
  toolMissing: "toolMissing",
  notVisible: "notVisible",
  forbidden: "forbidden",
  rateLimited: "rateLimited",
  unreachable: "unreachable",
  unsupportedRemote: "unsupported",
};

const folderProblems: Readonly<Record<string, FolderProblem>> = {
  privatePath: "private",
  notDirectory: "notDirectory",
  unreadable: "unreadable",
  outsideRoot: "outside",
  danglingLink: "unreadable",
};

const creationFailures: ReadonlySet<string> = new Set<CreationFailure>([
  "invalidName",
  "parentUnavailable",
  "destinationOccupied",
  "existingFile",
  "writeFailed",
  "sourceUnavailable",
  "unsupportedSource",
  "authenticationRequired",
  "authenticationFailed",
  "repositoryNotFound",
  "hostUnreachable",
  "gitFailed",
  "outsideBoundary",
  "addingDisabled",
  "operationLimit",
  "interrupted",
]);

function forgeProblem(reason: ForgeUnavailableReason): ForgeProblem {
  return forgeProblems[reason] ?? "other";
}

function failureOf(reason: string): CreationFailure {
  return creationFailures.has(reason) ? (reason as CreationFailure) : "other";
}

export function creationStateOf(creation: ProjectCreation): CreationState {
  const { state } = creation;
  switch (state.kind) {
    case "queued":
      return { kind: "running", stage: "queued", phase: null, percent: null };
    case "started":
      return {
        kind: "running",
        stage: state.stage,
        phase: state.progress?.phase ?? null,
        percent: state.progress?.percent ?? null,
      };
    case "completed":
      return { kind: "done", projectId: state.project.id };
    case "failed":
      return { kind: "failed", stage: state.stage, reason: failureOf(state.reason) };
    case "cancelled":
      return { kind: "cancelled" };
  }
}

export function listingOf(directory: HostDirectory): FolderListing {
  if (directory.kind === "missing")
    return {
      kind: "missing",
      path: directory.path,
      nearest: directory.nearest,
      remainder: directory.remainder,
      creatable: directory.creatable,
    };
  return {
    kind: "listed",
    path: directory.path,
    projectId: directory.projectId,
    entries: directory.entries
      .filter((entry) => entry.kind === "directory")
      .map((entry) => ({
        name: entry.name,
        hidden: entry.hidden,
        git: entry.git,
        projectId: entry.projectId,
      })),
  };
}

function summaryOf(repository: RepositorySummary): ShownRepository {
  const pushed = repository.pushedAt === null ? Number.NaN : Date.parse(repository.pushedAt);
  return {
    host: repository.host,
    owner: repository.owner,
    name: repository.name,
    description: repository.description,
    visibility: repository.visibility,
    defaultBranch: repository.defaultBranch,
    pushedAt: Number.isFinite(pushed) ? pushed : null,
    source: repository.httpsUrl,
  };
}

function referenceOf(text: string): RepositoryReference {
  const parsedReference = repositoryReference(text);
  const trimmed = text.trim();
  if (parsedReference !== null && !/[:@]/.test(trimmed) && trimmed.split("/").length === 2)
    return { kind: "name", owner: parsedReference.owner, name: parsedReference.name };
  return { kind: "url", url: trimmed.slice(0, 2048) };
}

function blockOf(state: LinkState): AddBlock | null {
  const phase = state.session.phase;
  if (phase === "unpaired" || (phase === "helloVerified" && state.session.unpairedReason !== null))
    return "unpaired";
  return phase === "sendable" ? null : "offline";
}

function folderRefusal(receipt: CommandReceipt): FolderProblem | null {
  if (receipt.kind !== "rejected") return null;
  const { failure } = receipt;
  if (failure.kind === "workspaceRefused") return folderProblems[failure.reason] ?? null;
  return null;
}

export function projectAdding(
  link: EnvironmentLink,
  feed: CatalogFeed,
  notes: CreationNotes,
): ProjectsClient {
  const closed: ProjectAccess = {
    scope: "project",
    add: "offline",
    manage: false,
    administer: false,
  };
  const access = new Store<ProjectAccess>(closed);
  const creations = new Store<readonly Creation[]>([]);
  const following = new Set<string>();
  let key: string | null = null;
  let environment: string | null = null;
  let reading = 0;

  const scopeOf = (): ProjectAccess["scope"] =>
    link.state.get().project === null ? "environment" : "project";

  const keep = (next: ProjectAccess): void => {
    const now = access.get();
    if (now.scope !== next.scope || now.add !== next.add || now.manage !== next.manage)
      access.set(next);
  };

  const remember = (id: string, note: CreationNote | null): void => {
    if (environment === null) return;
    const held = { ...notes.read(environment) };
    if (note === null) delete held[id];
    else held[id] = note;
    notes.write(environment, held);
  };

  const noteOf = (id: string): CreationNote | null =>
    environment === null ? null : (notes.read(environment)[id] ?? null);

  const put = (creation: ProjectCreation, fallback: CreationNote | null): Creation => {
    const note = noteOf(creation.operationId) ?? fallback;
    const shown: Creation = {
      id: creation.operationId,
      kind: note?.kind ?? (creation.operation === "clone" ? "clone" : "create"),
      name: note?.name ?? "",
      source: note?.source ?? null,
      destination: note?.destination ?? "",
      state: creationStateOf(creation),
    };
    const list = creations.get();
    creations.set(
      list.some((held) => held.id === shown.id)
        ? list.map((held) => (held.id === shown.id ? shown : held))
        : [...list, shown],
    );
    if (creation.state.kind === "completed") {
      feed.added(creation.state.project);
      remember(creation.operationId, null);
    }
    return shown;
  };

  const follow = async (creation: ProjectCreation): Promise<ProjectCreation> => {
    let current = creation;
    const id = current.operationId;
    if (following.has(id)) return current;
    following.add(id);
    try {
      while (current.state.kind === "queued" || current.state.kind === "started") {
        const next = await requestResult(
          link,
          "project.creation",
          {
            operationId: parsed(CommandIdSchema, id, "operationId"),
            after: current.sequence,
            waitMs: followWaitMs,
          },
          "projectCreation",
        );
        current = next.creation;
        put(current, null);
      }
      return current;
    } finally {
      following.delete(id);
    }
  };

  const restore = (current: string): void => {
    requestResult(link, "project.creations", {}, "projectCreations").then(
      (result) => {
        if (key !== current) return;
        for (const creation of result.creations) {
          put(creation, null);
          follow(creation).catch(() => undefined);
        }
      },
      () => undefined,
    );
  };

  const readAccess = (current: string): void => {
    reading += 1;
    const mine = reading;
    requestResult(link, "project.access", {}, "projectAccess").then(
      (result) => {
        if (key !== current || mine !== reading) return;
        const facts = result.access;
        keep({
          scope: facts.scope,
          add: facts.addProjects && facts.browseHost ? null : "limited",
          manage: facts.manageProjects,
          administer: facts.administerAccess,
        });
      },
      () => undefined,
    );
  };

  let permissions: LinkState["permissions"] | null = null;
  const sync = (): void => {
    const state = link.state.get();
    const id = state.environment?.id ?? null;
    if (id !== environment) {
      environment = id;
      creations.set([]);
    }
    const blocked = blockOf(state);
    const session = sendableOf(link);
    if (blocked !== null || session === null) {
      key = null;
      keep({ scope: scopeOf(), add: blocked ?? "offline", manage: false, administer: false });
      return;
    }
    if (minorOf(session) < PROJECT_ADDING_MINOR) {
      key = null;
      keep({ scope: scopeOf(), add: "outdated", manage: false, administer: false });
      return;
    }
    const next = String(session.generation);
    if (next === key && state.permissions === permissions) return;
    const fresh = next !== key;
    key = next;
    permissions = state.permissions;
    readAccess(next);
    if (fresh) restore(next);
  };
  link.state.subscribe(sync);
  link.notices((message) => {
    if (key !== null && message.kind === "project.listChanged") readAccess(key);
  });
  sync();

  const begin = (creation: ProjectCreation, note: CreationNote): void => {
    remember(creation.operationId, note);
    put(creation, note);
  };

  const clone = async (source: string, destination: string, name: string): Promise<string> => {
    const { creation } = await requestResult(
      link,
      "project.clone",
      { source, destination },
      "projectCreation",
    );
    begin(creation, { kind: "clone", name, source, destination });
    follow(creation).catch(() => undefined);
    return creation.operationId;
  };

  const browsePage = async (path: string, after: string | null): Promise<HostDirectory> => {
    const receipt = await receiptOf(link, "host.listDirectory", {
      directory: path,
      after,
      directoriesOnly: true,
    });
    const problem = folderRefusal(receipt);
    if (problem !== null) throw new FolderRefused(problem);
    if (receipt.kind === "accepted" && receipt.result.kind === "hostDirectoryListed")
      return receipt.result.directory;
    throw refusalOf(receipt) ?? refusal("err.generic.final");
  };

  return {
    access,
    places: async (): Promise<HostPlaces> => {
      const { places } = await requestResult(link, "host.places", {}, "hostPlaces");
      return { separator: places.separator, home: places.home, places: places.places };
    },
    recentFolders: async (): Promise<RecentFolders> => {
      const session = await sendableSoon(link, connectWait);
      if (minorOf(session) < EXECUTOR_SETUP_MINOR) return noRecentFolders;
      const read = () => requestResult(link, "host.recentFolders", { limit: 20 }, "recentFolders");
      const [{ places }, first] = await Promise.all([
        requestResult(link, "host.places", {}, "hostPlaces"),
        read(),
      ]);
      const recent = first.complete
        ? first
        : await new Promise<void>((resolve) => {
            setTimeout(resolve, 1_600);
          }).then(read, () => first);
      return {
        home: places.home,
        separator: places.separator,
        folders: recent.folders.map((folder) => ({
          path: folder.path,
          usedAt: folder.lastUsedAt,
          families: folder.families,
          projectId: folder.projectId,
          exists: folder.exists,
        })),
      };
    },
    browse: async (path) => {
      try {
        const first = await browsePage(path, null);
        if (first.kind !== "listed") return listingOf(first);
        let entries = first.entries;
        let next = first.next;
        for (let page = 1; next !== null && page < browsePages; page++) {
          const more = await browsePage(path, next);
          if (more.kind !== "listed") break;
          entries = [...entries, ...more.entries];
          next = more.next;
        }
        return listingOf({ ...first, entries, next });
      } catch (error) {
        if (error instanceof FolderRefused)
          return { kind: "refused", path, problem: error.problem };
        throw error;
      }
    },
    add: async (path, create) => {
      const { added } = await requestResult(
        link,
        "project.add",
        { path, createMissing: create },
        "projectAdded",
      );
      feed.added(added.project);
      return {
        projectId: added.project.id,
        existing: added.existing,
        created: added.createdDirectories,
        relations: added.relations.map((relation) => ({
          kind: relation.kind,
          projectId: relation.projectId,
          path: relation.path,
        })),
      };
    },
    forge: async () => {
      const { account } = await requestResult(
        link,
        "forge.account",
        { host: "github.com" },
        "forgeAccount",
      );
      return account.status.kind === "verified"
        ? { kind: "ready", login: account.status.account.login }
        : { kind: "unavailable", problem: forgeProblem(account.status.reason) };
    },
    lookup: async (text) => {
      const { lookup } = await requestResult(
        link,
        "project.lookupRepository",
        { reference: referenceOf(text) },
        "repositoryLookup",
      );
      return lookup.kind === "found"
        ? { kind: "found", repository: summaryOf(lookup.repository) }
        : { kind: "unavailable", problem: forgeProblem(lookup.reason) };
    },
    repositories: async (filter) => {
      const wanted = filter.trim().slice(0, 100);
      const { list } = await requestResult(
        link,
        "project.accountRepositories",
        { ...(wanted === "" ? {} : { filter: wanted }), after: null },
        "accountRepositories",
      );
      return list.kind === "listed"
        ? { kind: "listed", repositories: list.repositories.map(summaryOf) }
        : { kind: "unavailable", problem: forgeProblem(list.reason) };
    },
    clone,
    create: async (parent, name, git) => {
      const { creation } = await requestResult(
        link,
        "project.create",
        { parentPath: parent, name, files: [], ...(git ? { git: { commit: false } } : {}) },
        "projectCreation",
      );
      begin(creation, { kind: "create", name, source: null, destination: parent });
      const settled = await follow(creation);
      const state = settled.state;
      creations.set(creations.get().filter((held) => held.id !== settled.operationId));
      remember(settled.operationId, null);
      if (state.kind === "completed") return state.project.id;
      throw new Refusal(
        state.kind === "failed" ? `why.creation.${failureOf(state.reason)}` : "why.creation.other",
      );
    },
    creations,
    cancel: async (creationId) => {
      await requestResult(
        link,
        "project.cancelCreation",
        { operationId: parsed(CommandIdSchema, creationId, "operationId") },
        "projectCreation",
      ).then((result) => {
        put(result.creation, null);
      });
    },
    retry: async (creationId) => {
      const held = creations.get().find((creation) => creation.id === creationId);
      if (held === undefined || held.source === null) throw refusal("err.generic.final");
      const next = await clone(held.source, held.destination, held.name);
      creations.set(creations.get().filter((creation) => creation.id !== creationId));
      remember(creationId, null);
      return next;
    },
    dismiss: (creationId) => {
      creations.set(creations.get().filter((creation) => creation.id !== creationId));
      remember(creationId, null);
    },
    rename: async (projectId, name) => {
      const project = feed.project(projectId);
      if (project === undefined) throw refusal("err.project.not_active");
      const { project: renamed } = await requestResult(
        link,
        "project.rename",
        {
          projectId: parsed(ProjectIdSchema, projectId, "projectId"),
          baseVersion: project.version,
          name: name === null ? null : parsed(ProjectNameSchema, name, "name"),
        },
        "projectRenamed",
      );
      feed.added(renamed);
    },
    conversations: async (projectId) => {
      const receipt = await receiptOf(link, "project.remove", {
        projectId: parsed(ProjectIdSchema, projectId, "projectId"),
        expectedThreadCount: probeCount,
      });
      if (
        receipt.kind === "rejected" &&
        receipt.failure.kind === "projectRefused" &&
        receipt.failure.reason === "threadCountChanged" &&
        receipt.failure.threadCount !== undefined
      )
        return receipt.failure.threadCount;
      throw refusalOf(receipt) ?? refusal("err.generic.final");
    },
    remove: async (projectId, conversations) => {
      const { removed } = await requestResult(
        link,
        "project.remove",
        {
          projectId: parsed(ProjectIdSchema, projectId, "projectId"),
          expectedThreadCount: conversations,
        },
        "projectRemoved",
      );
      feed.removed(removed.projectId);
    },
  };
}

class FolderRefused extends Error {
  readonly problem: FolderProblem;
  constructor(problem: FolderProblem) {
    super(problem);
    this.problem = problem;
  }
}
