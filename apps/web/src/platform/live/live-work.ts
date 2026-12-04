import type { Connection } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { WorkClient } from "../contract";
import { accessScope } from "./access-scope";
import { catalogFeed } from "./catalog-feed";
import { connectionOf } from "./connection-state";
import { deviceAdmin } from "./device-admin";
import { executorSetup } from "./executor-setup";
import type { EnvironmentLink } from "./link";
import { quotaFeed } from "./quota-feed";
import { storedCreationNotes } from "./creation-notes";
import { type CreationNotes, projectAdding } from "./project-adding";
import { openScratch, startWork } from "./start-work";
import { readUsage } from "./usage-feed";
import { warmHint } from "./warm-hint";

export type WorkPart = Omit<
  WorkClient,
  "openThread" | "listFiles" | "searchFiles" | "projectBranches"
>;

export function workClient(
  link: EnvironmentLink,
  notes: CreationNotes = storedCreationNotes,
): WorkPart {
  let connected = false;
  let environment: string | null = null;
  const follow = (): Connection => {
    const state = link.state.get();
    const id = state.environment?.id ?? null;
    if (id !== null && id !== environment) {
      environment = id;
      connected = false;
    }
    const next = connectionOf(state, connected);
    if (next.link === "connected") connected = true;
    if (next.link === "offline") connected = false;
    return next;
  };
  const connection = new Store<Connection>(follow());
  link.state.subscribe(() => {
    connection.set(follow());
  });
  const catalog = catalogFeed(link);
  const projects = projectAdding(link, catalog, notes);
  const quotas = quotaFeed(link, catalog.catalog, accessScope(projects.access));
  return {
    connection,
    catalog: catalog.catalog,
    executors: executorSetup(link, catalog),
    devices: deviceAdmin(
      link,
      projects.access,
      () =>
        catalog.catalog.get().projects.find((project) => !project.scratch)?.id ??
        catalog.catalog.get().projects[0]?.id ??
        null,
    ),
    quotas: quotas.quotas,
    refreshQuota: quotas.refresh,
    usageHistory: (period) => readUsage(link, period, Date.now()),
    startThread: (start) => startWork(link, catalog.catalog.get(), start),
    warm: (hint) => {
      warmHint(link, hint);
    },
    projects,
    openScratch: () => openScratch(link, catalog),
  };
}
