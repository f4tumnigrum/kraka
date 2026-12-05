import type { ProjectAccess } from "@kraka/interface-core";
import type { Readable } from "../contract";
import type { EnvironmentLink } from "./link";

export type AccessScope = Readable<ProjectAccess["scope"]>;

export function linkScope(link: EnvironmentLink): AccessScope {
  return {
    get: () => (link.state.get().project === null ? "environment" : "project"),
    subscribe: link.state.subscribe,
  };
}

export function accessScope(access: Readable<ProjectAccess>): AccessScope {
  return { get: () => access.get().scope, subscribe: access.subscribe };
}
