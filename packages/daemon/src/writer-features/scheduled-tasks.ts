import {
  readManaged,
  readProject,
  readThread,
  type ScheduleAuthorization,
  type ScheduleExecutorDriver,
} from "@kraka/environment";
import {
  ChildModelSchema,
  ExecutorInstanceIdSchema,
  InstancePermissionSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import type { WriterFeature } from "./types";

// The timer has no connection. It asks the access store what the task's creator may do now.
export const scheduledTasks = {
  draining: (store) => store.services.scheduledTasks.stop(),
  register({ store, access, executors, replayModel, schedule, resume }) {
    const tasks = store.services.scheduledTasks;
    const authorize: ScheduleAuthorization = (principal, permission, target) => {
      if (target.kind === "environment") {
        if (target.environmentId !== access.identity.id) return false;
      } else if (target.kind === "thread") {
        const thread = readThread(store.db, target.threadId);
        if (!thread || !access.store.ensureThread(target.threadId, thread.projectId)) return false;
      } else {
        const project = readProject(store.db, target.projectId);
        if (!project || project.environmentId !== access.identity.id) return false;
        access.store.provisionProject(target.projectId);
      }
      return !!access.store.ceiling(principal, target, permission);
    };
    const replay = replayModel === null ? null : { id: replayModel, options: {} };
    const driver: ScheduleExecutorDriver = {
      async prepare(projectId, selection, owner) {
        const id = selection.instanceId ?? executors.registry.defaultFor(projectId);
        const cwd = id ? store.projectDirectory(projectId) : null;
        if (id && cwd && !executors.current(id, owner, cwd))
          await executors.lookup(id, owner, projectId);
      },
      choose(projectId, selection, owner) {
        const id = selection.instanceId ?? executors.registry.defaultFor(projectId);
        if (!id) {
          // A replay writer runs one model in ask mode and has no instance to name.
          const { model, mode, workspace } = selection;
          const fits =
            replay &&
            (!mode || mode === "ask") &&
            (!model || (model.id === replay.id && !Object.keys(model.options).length));
          return fits
            ? {
                resolved: { instanceId: null, model: replay, workspace, mode: "ask" },
                selected() {},
              }
            : null;
        }
        const cwd = store.projectDirectory(projectId);
        const entry = cwd ? executors.current(id, owner, cwd) : null;
        const chosen = executors.select(
          entry,
          selection.model ?? undefined,
          selection.mode ?? undefined,
        );
        const ceiling = access.store.ceiling(owner, { kind: "project", projectId }, "thread.send");
        const selected = chosen?.permission.selected;
        if (!chosen || !v.safeParse(InstancePermissionSchema, { ceiling, selected }).success)
          return null;
        return {
          resolved: {
            instanceId: chosen.reg.instanceId,
            model: chosen.model,
            workspace: selection.workspace,
            mode: chosen.permission.selected,
          },
          selected(roundId) {
            store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
              roundId,
              chosen.reg.instanceId,
              chosen.reg.version,
              JSON.stringify(chosen.model),
            ]);
          },
        };
      },
      forThread(threadId, selection) {
        const saved = executors.forThread(threadId);
        const mode = readThread(store.db, threadId)?.requestedMode ?? null;
        return saved
          ? {
              instanceId: v.parse(ExecutorInstanceIdSchema, saved.instance),
              model: v.parse(ChildModelSchema, JSON.parse(saved.model)),
              workspace: "projectRoot",
              mode: mode ?? selection.mode,
            }
          : { instanceId: null, model: replay, workspace: "projectRoot", mode: mode ?? "ask" };
      },
    };
    tasks.authorize = authorize;
    tasks.driver = driver;
    tasks.dispatched = ({ trigger, worktreeId }, commandId) => {
      if (trigger.dispatch.kind !== "queued") return;
      const managed = worktreeId ? readManaged(store.db, worktreeId) : null;
      // An isolated start prepares its worktree first. Its own completion starts the thread.
      if (
        managed &&
        (managed.claim.phase.kind === "building" || managed.claim.phase.kind === "preparing")
      )
        void resume(managed);
      else schedule(trigger.dispatch.threadId, commandId);
    };
    // The check after recovery is part of recovery. The periodic timer starts once the writer is ready.
    store.recovery.register("scheduled-tasks", () => tasks.tick());
    return () => tasks.start();
  },
} satisfies WriterFeature;
