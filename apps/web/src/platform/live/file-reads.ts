import {
  type FileHit,
  type FileTarget,
  type ProjectBranches,
  Refusal,
  type WorkFile,
} from "@kraka/interface-core";
import type { GitStatus, WorkspaceTarget } from "@kraka/protocol";
import type { WorkClient } from "../contract";
import { heldCheckout } from "./checkout-targets";
import type { EnvironmentLink } from "./link";
import { type Answer, ask } from "./repo-ask";
import { repoBranchesOf } from "./repo-projection";

export type FileReads = Pick<WorkClient, "listFiles" | "searchFiles" | "projectBranches">;

type ProjectTarget = Extract<WorkspaceTarget, { kind: "project" }>;

const listPages = 20;
const searchHits = 50;

function folderOf(directory: string): string | null {
  const trimmed = directory.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? null : trimmed;
}

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).toLowerCase();
}

function rankHits(hits: readonly FileHit[], query: string): readonly FileHit[] {
  const needle = query.toLowerCase();
  const score = (hit: FileHit): number => {
    const name = lastSegment(hit.path);
    return name.startsWith(needle) ? 0 : name.includes(needle) ? 1 : 2;
  };
  return [...hits]
    .sort(
      (first, second) =>
        score(first) - score(second) ||
        first.path.length - second.path.length ||
        (first.path < second.path ? -1 : first.path > second.path ? 1 : 0),
    )
    .slice(0, searchHits);
}

function headOf(snapshot: GitStatus): ProjectBranches["head"] {
  if (snapshot.kind !== "branch" && snapshot.kind !== "detailed") {
    return null;
  }
  return snapshot.head.kind === "branch"
    ? { kind: "branch", name: snapshot.head.name }
    : { kind: "detached", tip: snapshot.head.tip };
}

export function fileReads(link: EnvironmentLink): FileReads {
  const roots = new Map<string, Promise<ProjectTarget | null>>();

  const rootOf = (projectId: string, fresh: boolean): Promise<ProjectTarget | null> => {
    const held = fresh ? undefined : roots.get(projectId);
    if (held !== undefined) {
      return held;
    }
    const read = ask(link, "project.list", {}, "projectList").then((found) => {
      const project = found.projects.find((each) => each.id === projectId);
      const root = project?.root;
      return project === undefined || root === undefined
        ? null
        : {
            kind: "project" as const,
            projectId: project.id,
            directoryId: root.directoryId,
            generation: root.generation,
          };
    });
    roots.set(projectId, read);
    read.catch(() => {
      if (roots.get(projectId) === read) {
        roots.delete(projectId);
      }
    });
    return read;
  };

  const projectTarget = async (projectId: string): Promise<ProjectTarget> => {
    const target = await rootOf(projectId, false);
    if (target === null) {
      roots.delete(projectId);
      throw new Refusal("err.project.not_active");
    }
    return target;
  };

  const targetOf = async (target: FileTarget): Promise<WorkspaceTarget> => {
    if (target.worktreeId === null) {
      return projectTarget(target.projectId);
    }
    const held = heldCheckout(link, target.worktreeId);
    if (held === null) {
      throw new Refusal("err.workspace.not_active");
    }
    return held;
  };

  const retried = async <T>(
    target: FileTarget,
    run: (workspace: WorkspaceTarget) => Promise<T>,
  ): Promise<T> => {
    try {
      return await run(await targetOf(target));
    } catch (error) {
      if (
        !(error instanceof Refusal) ||
        error.key !== "err.workspace.not_active" ||
        target.worktreeId !== null
      ) {
        throw error;
      }
      const fresh = await rootOf(target.projectId, true);
      if (fresh === null) {
        throw new Refusal("err.project.not_active");
      }
      return run(fresh);
    }
  };

  const listFiles = (target: FileTarget, directory: string): Promise<readonly WorkFile[]> =>
    retried(target, async (workspace) => {
      const folder = folderOf(directory);
      const entries: WorkFile[] = [];
      let after: string | null = null;
      for (let page = 0; page < listPages; page += 1) {
        const found: Answer<"directoryListed"> = await ask(
          link,
          "workspace.list",
          { target: workspace, directory: folder, after },
          "directoryListed",
        );
        entries.push(...found.directory.entries);
        after = found.directory.next;
        if (after === null) {
          break;
        }
      }
      return entries.sort((first, second) =>
        first.name < second.name ? -1 : first.name > second.name ? 1 : 0,
      );
    });

  const searchFiles = async (target: FileTarget, query: string): Promise<readonly FileHit[]> => {
    const needle = query.trim();
    if (needle === "") {
      return [];
    }
    return retried(target, async (workspace) => {
      const found = await ask(
        link,
        "workspace.search",
        { target: workspace, mode: "name", query: needle, after: null },
        "workspaceMatches",
      );
      const hits: FileHit[] = [];
      for (const hit of found.search.hits) {
        if (hit.kind === "name") {
          hits.push({ path: hit.path, kind: hit.entryKind });
        }
      }
      return rankHits(hits, needle);
    });
  };

  const projectBranches = async (projectId: string): Promise<ProjectBranches> => {
    const target = await rootOf(projectId, false);
    if (target === null) {
      roots.delete(projectId);
      return { head: null, branches: [] };
    }
    const status = await ask(
      link,
      "git.readStatus",
      { target, granularity: "branch" },
      "gitStatus",
    );
    if (status.snapshot.kind === "notRepository") {
      return { head: null, branches: [] };
    }
    const listed = await ask(link, "git.listBranches", { target }, "branchesListed");
    return { head: headOf(status.snapshot), branches: repoBranchesOf(listed.locations.branches) };
  };

  return { listFiles, searchFiles, projectBranches };
}
