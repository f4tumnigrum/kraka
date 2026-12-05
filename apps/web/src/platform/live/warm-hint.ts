import {
  ChildModelSchema,
  EXECUTOR_WARM_MINOR,
  ExecutorInstanceIdSchema,
  ProjectIdSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import type { WarmHint } from "../contract";
import type { EnvironmentLink } from "./link";
import { minorOf, sendableOf } from "./work-request";

export function warmHint(link: EnvironmentLink, hint: WarmHint): void {
  const session = sendableOf(link);
  if (session === null || minorOf(session) < EXECUTOR_WARM_MINOR) return;
  const projectId = v.safeParse(ProjectIdSchema, hint.projectId);
  const instanceId = v.safeParse(ExecutorInstanceIdSchema, hint.executor.instanceId);
  const model =
    hint.executor.model === null ? null : v.safeParse(ChildModelSchema, hint.executor.model);
  if (!projectId.success || !instanceId.success || (model !== null && !model.success)) return;
  link
    .rpc("executor.warm", {
      projectId: projectId.output,
      instanceId: instanceId.output,
      model: model === null ? null : model.output,
      mode: hint.mode,
    })
    .catch(() => undefined);
}
