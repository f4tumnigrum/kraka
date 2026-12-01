import {
  parseThreadLink,
  resolveThreadLink,
  type ThreadLinkOutcome,
  type ThreadLinkTarget,
} from "@kraka/client-runtime";
import type { InstalledThread } from "@kraka/client-runtime/native-thread";
import { RouteIdSchema, type EnvironmentId, type ThreadId } from "@kraka/protocol";
import * as v from "valibot";
import type { OpenProject } from "./open-receiver";
import { openDesktopProfile } from "./profile";
import { savedRoutes } from "./saved-routes";

export async function openWorkTarget(input: {
  userData: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  sshConfig?: string;
  observed(record: object): void;
  installed(record: InstalledThread | undefined): void;
  changed(): void;
}) {
  const { environmentId, threadId } = input;
  const profile = await openDesktopProfile(input.userData, environmentId, threadId);
  let latest: InstalledThread | undefined;
  let closing: Promise<void> | undefined;
  const routes = savedRoutes({
    environmentId,
    threadId,
    profile,
    ...(input.sshConfig && { sshConfig: input.sshConfig }),
    observed: input.observed,
    installed(record) {
      latest = record;
      if (!closing) input.installed(record);
      if (!closing) input.changed();
    },
    changed() {
      if (!closing) input.changed();
    },
  });
  const live = () => !closing && !!latest && !!routes.viewer()?.current();
  return {
    environmentId,
    threadId,
    profile,
    routes,
    async routeId() {
      return (await profile.firstRoute())?.id ?? v.parse(RouteIdSchema, environmentId + "-local");
    },
    latest: () => latest,
    live,
    get closed() {
      return !!closing;
    },
    async link(): Promise<ThreadLinkOutcome> {
      const viewer = routes.viewer();
      return resolveThreadLink({
        target: { environmentId, threadId },
        catalog: await profile.catalog(),
        session: viewer?.snapshot() ?? null,
        authorization: viewer?.authorization() ?? null,
      });
    },
    async projects(): Promise<OpenProject[] | null> {
      const viewer = routes.viewer();
      if (!viewer || !live()) return null;
      const receipt = await viewer.rpc("project.list", {});
      if (receipt.kind !== "accepted" || receipt.result.kind !== "projectList") return null;
      return receipt.result.projects.filter((project) => project.environmentId === environmentId);
    },
    close() {
      closing ??= routes.close().finally(() => profile.close());
      return closing;
    },
  };
}
export type WorkTarget = Awaited<ReturnType<typeof openWorkTarget>>;

type LinkSource = "initial" | "running";
export type LinkedTarget = Pick<WorkTarget, "environmentId" | "threadId" | "closed" | "link">;

export function threadLinkRouter<T extends LinkedTarget = WorkTarget>(host: {
  current(): T | undefined;
  open(target: ThreadLinkTarget): Promise<T>;
  show(next: T): Promise<void>;
  focus(): void;
  observed(record: object): void;
}) {
  const reported = new WeakMap<T, { source: LinkSource; kind?: string }>();
  let work: Promise<unknown> = Promise.resolve();
  async function report(target: T) {
    const state = reported.get(target);
    if (!state || target.closed) return;
    const outcome = await target.link();
    if (target.closed || state.kind === outcome.kind) return;
    state.kind = outcome.kind;
    host.observed({
      kind: "threadLink",
      source: state.source,
      outcome: outcome.kind,
      environmentId: target.environmentId,
      threadId: target.threadId,
      ...(outcome.kind === "opened" && { through: outcome.head.through, canSend: outcome.canSend }),
      ...(outcome.kind === "inaccessible" && { reason: outcome.reason }),
      ...(outcome.kind === "identityMismatch" && {
        actualEnvironmentId: outcome.actualEnvironmentId,
      }),
    });
  }
  async function route(raw: string, source: LinkSource) {
    let parsed: ThreadLinkTarget;
    try {
      parsed = parseThreadLink(raw);
    } catch {
      host.observed({ kind: "threadLink", source, outcome: "malformed" });
      return;
    }
    const now = host.current();
    let target = now;
    if (
      !now ||
      now.closed ||
      now.environmentId !== parsed.environmentId ||
      now.threadId !== parsed.threadId
    ) {
      try {
        target = await host.open(parsed);
      } catch {
        host.observed({ kind: "threadLink", source, outcome: "unknownEnvironment", ...parsed });
        return;
      }
      reported.set(target, { source });
      await host.show(target);
    } else {
      reported.set(now, { source });
      host.focus();
    }
    if (target) await report(target);
  }
  return {
    route(raw: string, source: LinkSource) {
      const next = work.catch(() => {}).then(() => route(raw, source));
      work = next;
      return next;
    },
    changed(target: T) {
      void report(target).catch(() => {});
    },
    began(target: T, source: LinkSource) {
      reported.set(target, { source });
    },
  };
}
