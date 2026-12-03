import {
  type AdapterFamily,
  type Catalog,
  type ExecutorInstance,
  type ExecutorModel,
  type WorkProject,
  emptyCatalog,
} from "@kraka/interface-core";
import type { ExecutorCapabilities, ExecutorRefreshed, Project, ProjectId } from "@kraka/protocol";
import { Store } from "../../lib/store";
import type { Readable } from "../contract";
import type { EnvironmentLink, LinkState } from "./link";
import { type Sendable, requestResult, sendableOf } from "./work-request";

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

function modelsOf(models: Models): readonly ExecutorModel[] {
  return models.map((model) => ({
    id: model.id,
    name: model.displayName,
    isDefault: model.isDefault,
    options: Object.entries(model.options).map(([key, option]) => ({
      key,
      kind: option.kind,
      values: option.kind === "enum" ? option.values : [],
    })),
    unavailable: model.unavailableReason ?? null,
  }));
}

export function executorOf(
  capabilities: ExecutorCapabilities,
  refreshed: ExecutorRefreshed | null,
): ExecutorInstance {
  const permission = refreshed?.snapshot?.permission ??
    capabilities.permission ?? { ceiling: "ask", selected: "ask" };
  const matrix = refreshed?.snapshot?.matrix ?? capabilities.matrix;
  return {
    id: capabilities.instanceId,
    family: capabilities.family,
    name: refreshed?.displayName ?? familyNames[capabilities.family],
    enabled: refreshed?.enabled ?? true,
    signedIn: refreshed?.readiness.authenticated.state ?? "unknown",
    ceiling: permission.ceiling,
    mode: permission.selected,
    models: refreshed?.models ? modelsOf(refreshed.models.models) : [],
    capabilities: Object.entries(matrix).flatMap(([id, support]) =>
      support.kind === "unsupported" ? [] : [id],
    ),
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
    source?.kind === "created"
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
  readonly added: (project: Project) => WorkProject;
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
  let configured: readonly ExecutorCapabilities[] = [];
  let projects: readonly Project[] = [];
  const refreshed = new Map<string, ExecutorRefreshed>();
  const asked = new Set<string>();

  const publish = (): void => {
    catalog.set({
      projects: projects.map(projectOf),
      executors: configured.map((held) => executorOf(held, refreshed.get(held.instanceId) ?? null)),
    });
  };

  const probeProject = (): ProjectId | null =>
    (projects.find((project) => project.source?.kind !== "scratch") ?? projects[0])?.id ?? null;

  const refresh = (current: string): void => {
    const projectId = probeProject();
    if (projectId === null) return;
    for (const held of configured) {
      const ask = `${current}:${configuration?.version ?? ""}:${held.instanceId}:${String(held.version)}`;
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

  const list = (current: string): void => {
    requestResult(link, "project.list", {}, "projectList").then(
      (result) => {
        if (key !== current) return;
        projects = result.projects;
        publish();
        refresh(current);
      },
      () => undefined,
    );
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
    configured = configuration.executors;
    for (const id of [...refreshed.keys()])
      if (!configured.some((held) => held.instanceId === id)) refreshed.delete(id);
    publish();
    if (next === key) {
      refresh(next);
      return;
    }
    key = next;
    list(next);
  };

  link.state.subscribe(follow);
  follow();

  return {
    catalog,
    added: (project) => {
      projects = [...projects.filter((held) => held.id !== project.id), project];
      publish();
      if (key !== null) refresh(key);
      return projectOf(project);
    },
  };
}
