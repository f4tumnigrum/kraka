import {
  type AdapterFamily,
  type Catalog,
  type ExecutorDetail,
  type ExecutorInstance,
  type ExecutorModel,
  type ExecutorReadiness,
  type NextStep,
  type WorkProject,
  emptyCatalog,
  plainDetail,
  readyReadiness,
} from "@kraka/interface-core";
import {
  EXECUTOR_EDIT_MINOR,
  EXECUTOR_ENABLE_MINOR,
  type ExecutorCapabilities,
  type ExecutorRefreshed,
  type ExecutorSetup,
  ExecutorInstanceIdSchema,
  ObjectVersionSchema,
  type Project,
  type ProjectId,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { Readable } from "../contract";
import type { EnvironmentLink, LinkState } from "./link";
import { type ResultOf, type Sendable, minorOf, requestResult, sendableOf } from "./work-request";

const familyNames: Readonly<Record<AdapterFamily, string>> = {
  codex: "Codex",
  "claude-code": "Claude Code",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity",
  acp: "ACP",
  replay: "Replay",
};

type Models = NonNullable<ExecutorRefreshed["models"]>["models"];

function modelsOf(models: Models, chosen: string | null): readonly ExecutorModel[] {
  const known = chosen !== null && models.some((model) => model.id === chosen);
  return models.map((model) => ({
    id: model.id,
    name: model.displayName,
    isDefault: known ? model.id === chosen : model.isDefault,
    contextWindowTokens: model.contextWindowTokens ?? null,
    options: Object.entries(model.options).map(([key, option]) => ({
      key,
      kind: option.kind,
      values: option.kind === "enum" ? option.values : [],
    })),
    unavailable: model.unavailableReason ?? null,
  }));
}

export type Listing = ResultOf<"executorList">["executors"][number];

function listingOf(capabilities: ExecutorCapabilities): Listing {
  const permission = capabilities.permission ?? { ceiling: "ask", selected: "ask" };
  return {
    instanceId: capabilities.instanceId,
    family: capabilities.family,
    displayName: familyNames[capabilities.family],
    enabled: true,
    configurationVersion: v.parse(ObjectVersionSchema, String(capabilities.version)),
    permission,
    snapshot: { ...capabilities, permission },
    readiness: null,
  };
}

type Readiness = NonNullable<Listing["readiness"]>;

function stepOf(next: ExecutorSetup["nextStep"]): NextStep | null {
  switch (next.kind) {
    case "none":
    case "wait":
      return null;
    case "enable":
      return { kind: "enable" };
    case "checkAgain":
      return { kind: "check" };
    case "install":
      return { kind: "install", command: next.command, url: null };
    case "signIn":
      return { kind: "signIn", command: next.command, inProgram: next.inProgram, fromApp: false };
    case "signInHere":
      return {
        kind: "signIn",
        command: next.command,
        inProgram: next.inProgram,
        fromApp: next.interactions.length > 0,
      };
    case "update":
      return { kind: "update", command: next.command, version: next.minimum };
  }
}

function setupReadiness(setup: ExecutorSetup, checkedAt: number | null): ExecutorReadiness {
  const step = stepOf(setup.nextStep);
  const base = { step, checkedAt, checking: setup.checking, wasReady: true };
  switch (setup.nextStep.kind) {
    case "none":
      return { ...base, state: "ready" };
    case "wait":
      return { ...base, state: "unknown", checking: true };
    case "enable":
      return { ...base, state: "disabled" };
    case "install":
      return { ...base, state: "missing" };
    case "signIn":
    case "signInHere":
      return { ...base, state: "signedOut" };
    case "update":
      return { ...base, state: "updateNeeded" };
    case "checkAgain":
      return { ...base, state: "failing" };
  }
}

function layerReadiness(readiness: Readiness | null, enabled: boolean): ExecutorReadiness {
  if (!enabled) return { ...readyReadiness, state: "disabled", step: { kind: "enable" } };
  if (readiness === null) return { ...readyReadiness, state: "unknown" };
  const checkedAt = readiness.operation.verifiedAt ?? readiness.authenticated.verifiedAt;
  if (readiness.installed.state === "no")
    return {
      ...readyReadiness,
      state: "missing",
      step: { kind: "install", command: null, url: null },
      checkedAt,
    };
  if (readiness.authenticated.state === "no")
    return {
      ...readyReadiness,
      state: "signedOut",
      step: { kind: "signIn", command: null, inProgram: null, fromApp: false },
      checkedAt,
    };
  if (readiness.operation.state === "no" || readiness.model.state === "no")
    return { ...readyReadiness, state: "failing", step: { kind: "check" }, checkedAt };
  return { ...readyReadiness, checkedAt };
}

export function readinessOf(
  listing: Listing,
  refreshed: ExecutorRefreshed | null,
): ExecutorReadiness {
  const enabled = refreshed?.enabled ?? listing.enabled;
  const readiness = refreshed?.readiness ?? listing.readiness ?? null;
  const checkedAt =
    refreshed?.attemptedAt ??
    readiness?.operation.verifiedAt ??
    readiness?.installed.verifiedAt ??
    null;
  return listing.setup === undefined
    ? layerReadiness(readiness, enabled)
    : setupReadiness(listing.setup, checkedAt);
}

export type Rights = { readonly manage: boolean; readonly toggle: boolean; readonly edit: boolean };

const noRights: Rights = { manage: false, toggle: false, edit: false };

function detailOf(
  listing: Listing,
  refreshed: ExecutorRefreshed | null,
  rights: Rights,
): ExecutorDetail {
  const setup = listing.setup;
  const settings = setup?.settings;
  return {
    ...plainDetail,
    source: setup?.origin === "configured" ? "added" : "found",
    program: setup?.executable ?? null,
    version: setup?.programVersion ?? refreshed?.binaryVersion ?? null,
    canForget: rights.manage && setup !== undefined,
    canDisable: rights.manage && rights.toggle,
    ...(settings === undefined
      ? {}
      : {
          canEdit: rights.manage && rights.edit,
          account: settings.account,
          home: settings.home,
          launch: settings.launch,
          endpoint: settings.endpoint,
          takesEndpoint: settings.takesEndpoint,
          variables: settings.variables.map((variable) => ({
            name: variable.name,
            value: variable.kind === "secret" ? null : variable.value,
            secret: variable.kind === "secret",
          })),
          defaultModel: settings.defaultModel,
          hiddenModels: settings.hiddenModels,
          signInWays: settings.signInWays,
          advisedVersion: settings.advisedVersion,
        }),
  };
}

export function listedExecutor(
  listing: Listing,
  refreshed: ExecutorRefreshed | null,
  rights: Rights = noRights,
): ExecutorInstance {
  const permission =
    refreshed?.snapshot?.permission ?? listing.snapshot?.permission ?? listing.permission;
  const matrix = refreshed?.snapshot?.matrix ?? listing.snapshot?.matrix ?? null;
  return {
    id: listing.instanceId,
    family: listing.family,
    name: refreshed?.displayName ?? listing.displayName,
    enabled: refreshed?.enabled ?? listing.enabled,
    signedIn:
      (listing.setup === undefined
        ? refreshed?.readiness.authenticated.state
        : listing.readiness?.authenticated.state) ??
      refreshed?.readiness.authenticated.state ??
      listing.readiness?.authenticated.state ??
      "unknown",
    ceiling: permission.ceiling,
    mode: permission.selected,
    models: refreshed?.models
      ? modelsOf(refreshed.models.models, listing.setup?.settings?.defaultModel?.id ?? null)
      : [],
    capabilities:
      matrix === null
        ? []
        : Object.entries(matrix).flatMap(([id, support]) =>
            support.kind === "unsupported" ? [] : [id],
          ),
    readiness: readinessOf(listing, refreshed),
    detail: detailOf(listing, refreshed, rights),
  };
}

function lastSegment(path: string): string {
  return (
    path
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ?? path
  );
}

export function projectOf(project: Project): WorkProject {
  const root = project.root?.realPath ?? null;
  const source = project.source;
  const name =
    project.name !== undefined
      ? project.name
      : source?.kind === "created"
        ? source.name
        : root !== null
          ? lastSegment(root)
          : source?.kind === "clone"
            ? lastSegment(source.remote).replace(/\.git$/, "")
            : source?.kind === "scratch"
              ? "scratch"
              : project.id;
  return {
    id: project.id,
    name,
    root: source?.kind === "scratch" ? null : root,
    repository: project.root?.repository != null,
    scratch: source?.kind === "scratch",
  };
}

export interface CatalogFeed {
  readonly catalog: Readable<Catalog>;
  readonly listed: (instanceId: string) => Listing | undefined;
  readonly reprobe: (instanceIds: readonly string[]) => Promise<void>;
  readonly relist: () => void;
  readonly added: (project: Project) => WorkProject;
  readonly project: (projectId: string) => Project | undefined;
  readonly removed: (projectId: string) => void;
}

export function ended(state: LinkState): boolean {
  const phase = state.session.phase;
  return phase === "closed" || phase === "failed" || phase === "unpaired";
}

export function catalogFeed(link: EnvironmentLink): CatalogFeed {
  const catalog = new Store<Catalog>(emptyCatalog);
  let environment: string | null = null;
  let key: string | null = null;
  let configuration: Sendable["configuration"] | null = null;
  let configured: readonly Listing[] = [];
  let projects: readonly Project[] = [];
  let listing = 0;
  let projecting = 0;
  const refreshed = new Map<string, ExecutorRefreshed>();
  const asked = new Set<string>();

  const publish = (): void => {
    const session = sendableOf(link);
    const minor = session === null ? 0 : minorOf(session);
    const rights: Rights = {
      manage: link.state.get().permissions.includes("settings.change"),
      toggle: minor >= EXECUTOR_ENABLE_MINOR,
      edit: minor >= EXECUTOR_EDIT_MINOR,
    };
    catalog.set({
      projects: projects.map(projectOf),
      executors: configured.map((held) =>
        listedExecutor(held, refreshed.get(held.instanceId) ?? null, rights),
      ),
    });
  };

  const probeProject = (session: Sendable): ProjectId | null | undefined => {
    const own = link.state.get().project;
    if (own !== null) return own;
    if (minorOf(session) >= 11) return null;
    return (projects.find((project) => project.source?.kind !== "scratch") ?? projects[0])?.id;
  };

  const refresh = (current: string): void => {
    const session = sendableOf(link);
    if (session === null) return;
    const projectId = probeProject(session);
    if (projectId === undefined) return;
    for (const held of configured) {
      if (!held.enabled) continue;
      const step = held.setup?.nextStep.kind ?? "";
      const ask = `${current}:${held.instanceId}:${held.configurationVersion}:${step}`;
      if (asked.has(ask)) continue;
      asked.add(ask);
      requestResult(
        link,
        "executor.refresh",
        { projectId, instanceId: held.instanceId },
        "executorRefreshed",
      ).then(
        (result) => {
          if (key !== current) return;
          refreshed.set(result.instanceId, result);
          publish();
        },
        () => {
          if (key === current) asked.delete(ask);
        },
      );
    }
  };

  const listProjects = (current: string): void => {
    projecting += 1;
    const mine = projecting;
    requestResult(link, "project.list", {}, "projectList").then(
      (result) => {
        if (key !== current || mine !== projecting) return;
        projects = result.projects;
        publish();
        refresh(current);
      },
      () => undefined,
    );
  };

  const listExecutors = (current: string): void => {
    const session = sendableOf(link);
    if (session === null || minorOf(session) < 12) return;
    listing += 1;
    const mine = listing;
    requestResult(link, "executor.list", {}, "executorList").then(
      (result) => {
        if (key !== current || mine !== listing) return;
        adopt(result.executors);
        publish();
        refresh(current);
      },
      () => undefined,
    );
  };

  const adopt = (next: readonly Listing[]): void => {
    configured = next;
    for (const id of [...refreshed.keys()])
      if (!configured.some((held) => held.instanceId === id)) refreshed.delete(id);
  };

  const reset = (): void => {
    key = null;
    configuration = null;
    configured = [];
    projects = [];
    refreshed.clear();
    asked.clear();
    catalog.set(emptyCatalog);
  };

  const follow = (): void => {
    const state = link.state.get();
    const id = state.environment?.id ?? null;
    if (ended(state)) {
      environment = null;
      reset();
      return;
    }
    if (id !== null && environment !== null && id !== environment) reset();
    if (id !== null) environment = id;
    const session = sendableOf(link);
    if (session === null) return;
    const next = String(session.generation);
    if (next === key && session.configuration === configuration) return;
    configuration = session.configuration;
    if (minorOf(session) < 12) adopt(configuration.executors.map(listingOf));
    publish();
    if (next === key) {
      refresh(next);
      return;
    }
    key = next;
    listProjects(next);
    listExecutors(next);
  };

  link.notices((message) => {
    if (key === null) return;
    if (message.kind === "executor.listChanged") listExecutors(key);
    if (message.kind === "project.listChanged") listProjects(key);
  });
  link.state.subscribe(follow);
  follow();

  const reprobe = async (instanceIds: readonly string[]): Promise<void> => {
    const current = key;
    const session = sendableOf(link);
    if (current === null || session === null) return;
    const projectId = probeProject(session);
    if (projectId === undefined) return;
    await Promise.all(
      instanceIds.map((instanceId) =>
        requestResult(
          link,
          "executor.refresh",
          { projectId, instanceId: v.parse(ExecutorInstanceIdSchema, instanceId), force: true },
          "executorRefreshed",
        ).then(
          (result) => {
            if (key !== current) return;
            refreshed.set(result.instanceId, result);
            publish();
          },
          () => undefined,
        ),
      ),
    );
  };

  return {
    catalog,
    listed: (instanceId) => configured.find((held) => held.instanceId === instanceId),
    reprobe,
    relist: () => {
      if (key !== null) listExecutors(key);
    },
    added: (project) => {
      projects = [...projects.filter((held) => held.id !== project.id), project];
      publish();
      if (key !== null) refresh(key);
      return projectOf(project);
    },
    project: (projectId) => projects.find((held) => held.id === projectId),
    removed: (projectId) => {
      projects = projects.filter((held) => held.id !== projectId);
      publish();
    },
  };
}
