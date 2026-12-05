import { mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  isTerminalRoundPhase,
  CommandIdSchema,
  ProjectSchema,
  REQUEST_METHODS,
  ThreadSchema,
  type CommandReceipt,
  type ProjectAdded,
  type ProjectId,
  type ProjectRefusal,
  type SignedRequest,
  type ThreadId,
  type WorktreeId,
} from "@kraka/protocol";
import { readSetting } from "../settings/settings";
import { settingsSnapshot } from "../settings/setting-store";
import { recordCommand, reject, type CommandContext } from "../store/command-receipts";
import type { EnvironmentStore } from "../store/store";
import { readProject } from "../store/store";
import { nextVersion } from "../thread/input-store";
import { threadRounds } from "../thread/input-store";
import { deleteThread } from "../thread/thread-delete";
import { insidePath, locateHostPath } from "./host-browse";
import { physicalDirectory } from "./project-directory";
import { installProject } from "./project-registration";

type Payload<M extends SignedRequest["method"]> = Extract<SignedRequest, { method: M }>["payload"];
function refusal(
  commandId: CommandContext["commandId"],
  operation: ProjectRefusal["operation"],
  reason: ProjectRefusal["reason"],
  extra: Pick<ProjectRefusal, "currentVersion" | "threadCount"> = {},
): CommandReceipt {
  return {
    kind: "rejected",
    commandId,
    failure: { kind: "projectRefused", operation, reason, ...extra },
  };
}
const located: Record<string, ProjectRefusal["reason"]> = {
  privatePath: "privatePath",
  notDirectory: "notDirectory",
  unreadable: "unreadable",
};
function environmentTarget(ctx: CommandContext) {
  return { kind: "environment", environmentId: ctx.transaction.writer.environmentId } as const;
}
export function projectPaths(ctx: Pick<CommandContext, "transaction">) {
  return ctx.transaction.db
    .query<{ id: ProjectId; path: string; data: string }, [string]>(
      "SELECT id,path,data FROM projects WHERE environment=? ORDER BY rowid",
    )
    .all(ctx.transaction.writer.environmentId)
    .filter((row) => v.parse(ProjectSchema, JSON.parse(row.data)).source?.kind !== "scratch")
    .map(({ id, path }) => ({ id, path }));
}

export function pairedDevicesFullAccess(store: EnvironmentStore) {
  const query = {
    field: "pairedDevicesFullAccess",
    target: { kind: "environment", environmentId: store.writer.environmentId },
    checkout: null,
  } as const;
  const snapshot = settingsSnapshot(store, query);
  const row = snapshot && readSetting(snapshot, query);
  return row?.field !== "pairedDevicesFullAccess" || row.effective.value;
}

export function addProjectPath(
  ctx: CommandContext,
  p: Payload<"project.add">,
  excluded: readonly string[],
): CommandReceipt {
  const { commandId } = ctx;
  return recordCommand(ctx, REQUEST_METHODS.addProject, p, environmentTarget(ctx), () => {
    const refuse = (reason: ProjectRefusal["reason"]) => refusal(commandId, "add", reason);
    const found = locateHostPath(p.path, excluded);
    if (found.kind === "refused") return refuse(located[found.reason] ?? "unreadable");
    let real: string,
      createdDirectories = 0;
    if (found.kind === "missing") {
      if (!p.createMissing) return refuse("missing");
      if (found.nearest === null || !found.creatable) return refuse("notCreatable");
      real = join(found.nearest, ...found.remainder);
      try {
        mkdirSync(real, { recursive: true });
      } catch {
        return refuse("notCreatable");
      }
      createdDirectories = found.remainder.length;
    } else {
      real = found.real;
      try {
        if (!statSync(real).isDirectory()) return refuse("notDirectory");
        readdirSync(real);
      } catch {
        return refuse("unreadable");
      }
    }
    const physical = physicalDirectory(real);
    if (!physical || physical.realPath !== real) return refuse("replacedDirectory");
    const installed = installProject(
      ctx.transaction.db,
      ctx.transaction.writer.environmentId,
      physical,
    );
    if (!installed) return refuse("replacedDirectory");
    const relations: ProjectAdded["relations"] = [];
    for (const { id, path } of projectPaths(ctx)) {
      if (id === installed.project.id) continue;
      if (insidePath(path, real)) relations.push({ kind: "inside", projectId: id, path });
      else if (insidePath(real, path)) relations.push({ kind: "contains", projectId: id, path });
    }
    return {
      kind: "projectAdded",
      added: {
        project: installed.project,
        existing: installed.kind === "existing",
        createdDirectories,
        relations,
      },
    };
  });
}

export function renameProject(ctx: CommandContext, p: Payload<"project.rename">): CommandReceipt {
  const { commandId, transaction } = ctx;
  return recordCommand(ctx, REQUEST_METHODS.renameProject, p, environmentTarget(ctx), () => {
    const project = readProject(transaction.db, p.projectId);
    if (!project || project.environmentId !== transaction.writer.environmentId)
      return reject(commandId, "notFound");
    if (project.source?.kind === "scratch") return refusal(commandId, "rename", "scratch");
    if (project.version !== p.baseVersion)
      return refusal(commandId, "rename", "versionConflict", { currentVersion: project.version });
    const { name: _old, ...rest } = project;
    const next = v.parse(ProjectSchema, {
      ...rest,
      ...(p.name === null ? {} : { name: p.name }),
      version: nextVersion(project.version),
    });
    transaction.db.run("UPDATE projects SET data=? WHERE id=?", [JSON.stringify(next), next.id]);
    return { kind: "projectRenamed", project: next };
  });
}

export function removeProject(ctx: CommandContext, p: Payload<"project.remove">) {
  const { commandId, transaction: store } = ctx;
  const cleanups: { worktreeId: WorktreeId; threadId: ThreadId }[] = [];
  const receipt = recordCommand(
    ctx,
    REQUEST_METHODS.removeProject,
    p,
    environmentTarget(ctx),
    () => {
      const project = readProject(store.db, p.projectId);
      if (!project || project.environmentId !== store.writer.environmentId)
        return reject(commandId, "notFound");
      if (project.source?.kind === "scratch") return refusal(commandId, "remove", "scratch");
      const threads = store.db
        .query<{ data: string }, [string]>(
          "SELECT data FROM threads WHERE json_extract(data,'$.projectId')=? ORDER BY rowid",
        )
        .all(project.id)
        .map((row) => v.parse(ThreadSchema, JSON.parse(row.data)))
        .filter((thread) => thread.deletedAt === undefined);
      if (threads.length !== p.expectedThreadCount)
        return refusal(commandId, "remove", "threadCountChanged", { threadCount: threads.length });
      if (
        threads.some((thread) =>
          threadRounds(store, thread.id).some(
            (round) => !isTerminalRoundPhase(round.attempt.phase),
          ),
        )
      )
        return refusal(commandId, "remove", "roundRunning");
      for (const thread of threads) {
        const deleted = deleteThread(
          { ...ctx, commandId: v.parse(CommandIdSchema, crypto.randomUUID()) },
          { threadId: thread.id, baseVersion: thread.version },
        );
        if (deleted.receipt.kind !== "accepted" || deleted.stopping.length || deleted.setup)
          throw Error("A thread of the removed project could not be deleted");
        if (deleted.cleanup) cleanups.push({ worktreeId: deleted.cleanup, threadId: thread.id });
      }
      store.db.run("DELETE FROM projects WHERE id=?", [project.id]);
      return {
        kind: "projectRemoved",
        removed: { projectId: project.id, threadIds: threads.map((thread) => thread.id) },
      };
    },
  );
  return { receipt, cleanups };
}
