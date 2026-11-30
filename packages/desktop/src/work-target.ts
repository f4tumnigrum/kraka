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

/** Everything the work window holds for one environment and thread. It has no Electron import. */
export async function openWorkTarget(input: {
  userData: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  sshConfig?: string;
  /** Private host observations: IDs, counts and sanitized diagnostics only. */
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
    /** The saved route a link opens: the device's own first choice for this environment. */
    async routeId() {
      return (await profile.firstRoute())?.id ?? v.parse(RouteIdSchema, environmentId + "-local");
    },
    latest: () => latest,
    live,
    get closed() {
      return !!closing;
    },
    /** How the window's own target resolves as a link, from this device's catalog and session. */
    async link(): Promise<ThreadLinkOutcome> {
      const viewer = routes.viewer();
      return resolveThreadLink({
        target: { environmentId, threadId },
        catalog: await profile.catalog(),
        session: viewer?.snapshot() ?? null,
        authorization: viewer?.authorization() ?? null,
      });
    },
    /**
     * The projects this device may read in the environment, from its verified session. The answer
     * is null without a session that currently holds the installed thread.
     */
    async projects(): Promise<OpenProject[] | null> {
      const viewer = routes.viewer();
      if (!viewer || !live()) return null;
      const receipt = await viewer.rpc("project.list", {});
      if (receipt.kind !== "accepted" || receipt.result.kind !== "projectList") return null;
      return receipt.result.projects.filter((project) => project.environmentId === environmentId);
    },
    /** Stops sessions and owned SSH children, then closes the device files. */
    close() {
      closing ??= routes.close().finally(() => profile.close());
      return closing;
    },
  };
}
export type WorkTarget = Awaited<ReturnType<typeof openWorkTarget>>;

type LinkSource = "initial" | "running";
/** What link routing reads of a target. */
export type LinkedTarget = Pick<WorkTarget, "environmentId" | "threadId" | "closed" | "link">;

/**
 * Routes application links to the one work window. The first URL argument and a URL handed over
 * by a later launch go through the same parser. A link selects an environment and a thread only.
 */
export function threadLinkRouter<T extends LinkedTarget = WorkTarget>(host: {
  current(): T | undefined;
  /** Open the device's saved state for a target. It fails for an environment without a registration. */
  open(target: ThreadLinkTarget): Promise<T>;
  /** Make a newly opened target the window's one, closing the target it replaces. */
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
      // A filesystem path, another scheme or a damaged link selects nothing.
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
        // No registration on this device: the window keeps its target.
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
    /** Links are handled one at a time, in arrival order. */
    route(raw: string, source: LinkSource) {
      const next = work.catch(() => {}).then(() => route(raw, source));
      work = next;
      return next;
    },
    /** Call when a target's session or installation changed. */
    changed(target: T) {
      void report(target).catch(() => {});
    },
    /** Name the link that started the process, before its target has a session. */
    began(target: T, source: LinkSource) {
      reported.set(target, { source });
    },
  };
}
