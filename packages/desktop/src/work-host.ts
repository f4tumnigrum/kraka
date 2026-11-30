import { parseThreadLink, type ThreadLinkTarget } from "@kraka/client-runtime";
import { desktopOpenEndpoint } from "@kraka/client-runtime/desktop-open";
import type { InstalledThread } from "@kraka/client-runtime/native-thread";
import { RouteIdSchema, type Route, type RouteId } from "@kraka/protocol";
import * as v from "valibot";
import { desktopInstances } from "./instance";
import { desktopOpenReceiver, listenDesktopOpen, type ProjectOpened } from "./open-receiver";
import { openWorkTarget, threadLinkRouter, type WorkTarget } from "./work-target";

/** The first application link among launch arguments. A path or a switch is never read as one. */
export const launchLink = (argv: readonly string[]) =>
  argv.find((arg) => /^kraka:/i.test(arg)) ?? null;

/** What the host needs from the one work window. The Electron shell implements it. */
export type WorkWindow = {
  /** Show the page of a target. The page then connects the named saved route through the bridge. */
  load(target: ThreadLinkTarget & { routeId: RouteId }): Promise<void>;
  installed(record: InstalledThread): void;
  /** Hand a project to the page. Resolves when the page accepted it, rejects without a page. */
  projectOpened(opened: ProjectOpened): Promise<void>;
  focus(): void;
};

const acceptTimeoutMs = 5000;

/**
 * The main-process owner of the work window's target, of application links and of the per-user
 * endpoint for `kraka open`. It has no Electron import: the shell supplies the window.
 */
export async function desktopWorkHost(input: {
  userData: string;
  stateDir: string;
  /** The installed `kraka` program, which reads the local environment's published instance. */
  launcher(): Promise<string>;
  sshConfig?: string;
  /** The link among the launch arguments, if any. It names the first target. */
  initialLink: string | null;
  /** The target the launch switches name, used without an initial link. */
  switches(): ThreadLinkTarget;
  /** Private host observations of saved routes: IDs, counts and sanitized diagnostics only. */
  observed(record: object): void;
  /** Private host observations of links and open requests, apart from the route records. */
  linked(record: object): void;
  window: WorkWindow;
  env?: Record<string, string | undefined>;
}) {
  const { observed, linked: report, window } = input;
  // A target a link selected dials the device's own first saved route. A target the launch
  // switches named keeps asking for the local route, as before links existed.
  const byLink = new WeakSet<WorkTarget>();
  const instances = desktopInstances(input.launcher, input.stateDir);
  let closed = false;
  let target: WorkTarget;
  let linked: ThreadLinkTarget | null = null;
  try {
    if (input.initialLink) linked = parseThreadLink(input.initialLink);
  } catch {
    report({ kind: "threadLink", source: "initial", outcome: "malformed" });
  }
  /** Open a target whose events reach the window only while it is the current one. */
  async function attach(next: ThreadLinkTarget): Promise<WorkTarget> {
    const opened: WorkTarget = await openWorkTarget({
      userData: input.userData,
      ...next,
      ...(input.sshConfig && { sshConfig: input.sshConfig }),
      observed,
      installed(record) {
        if (record && !closed && target === opened) window.installed(record);
      },
      changed() {
        if (!closed && target === opened) links.changed(opened);
      },
    });
    return opened;
  }
  /** Save the local environment's own loopback route when the target is that environment. */
  async function discoverLocalRoute() {
    const instance = await instances.read();
    if (closed || !instance || instance.environmentId !== target.environmentId)
      return "unavailable";
    const endpoint = new URL(instance.endpoint);
    if (
      endpoint.protocol !== "ws:" ||
      endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/ws"
    )
      return "unavailable";
    endpoint.protocol = "http:";
    const discovered: Route = {
      environmentId: target.environmentId,
      id: v.parse(RouteIdSchema, target.environmentId + "-local"),
      kind: "local",
      endpoint: endpoint.origin,
      status: { kind: "untested" },
    };
    await target.profile.saveLocalRoute(discovered);
  }
  const load = async () =>
    window.load({
      environmentId: target.environmentId,
      threadId: target.threadId,
      routeId: byLink.has(target)
        ? await target.routeId()
        : v.parse(RouteIdSchema, target.environmentId + "-local"),
    });
  const links = threadLinkRouter({
    current: () => (closed ? undefined : target),
    async open(next) {
      const opened = await attach(next);
      byLink.add(opened);
      return opened;
    },
    async show(next) {
      const previous = target;
      target = next;
      await previous.close();
      await discoverLocalRoute();
      if (closed) return;
      await load();
      window.focus();
    },
    focus: () => {
      if (!closed) window.focus();
    },
    observed: report,
  });
  target = await attach(linked ?? input.switches());
  if (linked) {
    byLink.add(target);
    links.began(target, "initial");
  }
  await discoverLocalRoute();

  const receiver = desktopOpenReceiver({
    async projects() {
      // The command names a directory of this machine, so only the local environment can hold it.
      const local = await instances.read();
      if (closed || !local || local.environmentId !== target.environmentId) return null;
      return target.projects();
    },
    async accept(opened) {
      if (closed || opened.environmentId !== target.environmentId)
        throw Error("No work window for this environment");
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          window.projectOpened(opened),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(Error("The work window did not accept the project")),
              acceptTimeoutMs,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      window.focus();
      report({ kind: "projectOpened", ...opened });
    },
  });
  let endpoint: Awaited<ReturnType<typeof listenDesktopOpen>> | undefined;
  let closing: Promise<void> | undefined;
  return {
    instances,
    links,
    target: () => target,
    discoverLocalRoute,
    load,
    get closed() {
      return closed;
    },
    /** Open the per-user endpoint. Call once the window can accept a project. */
    async listen() {
      try {
        const listening = await listenDesktopOpen(desktopOpenEndpoint(input.env), receiver.handle);
        if (closed) return void (await listening.close());
        endpoint = listening;
        report({ kind: "openEndpoint", state: "listening" });
      } catch {
        // Another host of this user holds the endpoint. This window still works without it.
        report({ kind: "openEndpoint", state: "unavailable" });
      }
    },
    /** The window is gone: stop accepting requests and release sessions and device files. */
    close() {
      closed = true;
      closing ??= (async () => {
        await endpoint?.close();
        await target.close();
      })();
      return closing;
    },
  };
}
export type DesktopWorkHost = Awaited<ReturnType<typeof desktopWorkHost>>;
