import { parseThreadLink, type ThreadLinkTarget } from "@kraka/client-runtime";
import { desktopOpenEndpoint } from "@kraka/client-runtime/desktop-open";
import type { InstalledThread } from "@kraka/client-runtime/native-thread";
import { RouteIdSchema, type Route, type RouteId } from "@kraka/protocol";
import * as v from "valibot";
import { desktopInstances } from "./instance";
import { desktopOpenReceiver, listenDesktopOpen, type ProjectOpened } from "./open-receiver";
import { openWorkTarget, threadLinkRouter, type WorkTarget } from "./work-target";

export const launchLink = (argv: readonly string[]) =>
  argv.find((arg) => /^kraka:/i.test(arg)) ?? null;

export type WorkWindow = {
  load(target: ThreadLinkTarget & { routeId: RouteId }): Promise<void>;
  installed(record: InstalledThread): void;
  projectOpened(opened: ProjectOpened): Promise<void>;
  focus(): void;
};

const acceptTimeoutMs = 5000;

export async function desktopWorkHost(input: {
  userData: string;
  stateDir: string;
  launcher(): Promise<string>;
  sshConfig?: string;
  initialLink: string | null;
  switches(): ThreadLinkTarget;
  observed(record: object): void;
  linked(record: object): void;
  window: WorkWindow;
  env?: Record<string, string | undefined>;
}) {
  const { observed, linked: report, window } = input;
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
    async listen() {
      try {
        const listening = await listenDesktopOpen(desktopOpenEndpoint(input.env), receiver.handle);
        if (closed) return void (await listening.close());
        endpoint = listening;
        report({ kind: "openEndpoint", state: "listening" });
      } catch {
        report({ kind: "openEndpoint", state: "unavailable" });
      }
    },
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
