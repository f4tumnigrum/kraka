import { join, resolve } from "node:path";
import * as v from "valibot";
import {
  migrateRouteCatalog,
  RouteIdSchema,
  type EnvironmentId,
  type EnvironmentIdentity,
  type Route,
  type RouteCatalog,
} from "@kraka/protocol";
import { orderedCatalogRoutes, sameEnvironmentIdentity } from "@kraka/client-runtime";
import type { TransactionalState } from "@kraka/client-runtime";

export interface LocalInstance {
  readonly environmentId: EnvironmentId;
  readonly endpoint: string;
}

const catalogKey = "routeCatalog";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function desktopDeviceDirectory(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  desk: string,
  owned: boolean,
): string {
  if (!owned) return sharedDeviceDirectory(env, home);
  const chosen = env["KRAKA_DESKTOP_DEVICE_DIR"];
  return resolve(chosen === undefined || chosen === "" ? join(desk, "device") : chosen);
}

export function sharedDeviceDirectory(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  const chosen = env["KRAKA_CLIENT_DIR"];
  return resolve(chosen === undefined || chosen === "" ? join(home, ".kraka-client") : chosen);
}

export function localRoute(instance: LocalInstance): Route | null {
  const endpoint = URL.parse(instance.endpoint);
  if (
    endpoint === null ||
    endpoint.protocol !== "ws:" ||
    endpoint.hostname !== "127.0.0.1" ||
    endpoint.pathname !== "/ws" ||
    endpoint.username !== "" ||
    endpoint.password !== "" ||
    endpoint.search !== "" ||
    endpoint.hash !== ""
  )
    return null;
  endpoint.protocol = "http:";
  return {
    environmentId: instance.environmentId,
    id: v.parse(RouteIdSchema, `${instance.environmentId}-local`),
    kind: "local",
    endpoint: endpoint.origin,
    status: { kind: "untested" },
  };
}

function catalogOf(data: Uint8Array | null): RouteCatalog {
  const result = migrateRouteCatalog(data ? JSON.parse(decoder.decode(data)) : null);
  if (result.kind !== "ready") throw Error("Desktop route catalog unavailable");
  return result.catalog;
}

function loopback(route: Route): boolean {
  const endpoint = URL.parse(route.endpoint);
  return route.kind === "local" && endpoint !== null && endpoint.hostname === "127.0.0.1";
}

export async function savedEnvironments(state: TransactionalState): Promise<EnvironmentId[]> {
  return catalogOf(await state.read(catalogKey))
    .environments.filter((entry) => entry.pinnedIdentity !== null && entry.routes.some(loopback))
    .map((entry) => entry.environmentId);
}

export async function savedLocalRoutes(
  state: TransactionalState,
  identity: EnvironmentIdentity,
): Promise<Route[]> {
  const entry = catalogOf(await state.read(catalogKey)).environments.find(
    (each) => each.environmentId === identity.id,
  );
  if (!entry?.pinnedIdentity || !sameEnvironmentIdentity(entry.pinnedIdentity, identity)) return [];
  return orderedCatalogRoutes(entry).filter(loopback);
}

export async function saveLocalRoute(
  state: TransactionalState,
  identity: EnvironmentIdentity,
  route: Route,
): Promise<void> {
  await state.transact([catalogKey], ([data]) => {
    const current = catalogOf(data ?? null);
    const old = current.environments.find((each) => each.environmentId === identity.id);
    if (old?.pinnedIdentity && !sameEnvironmentIdentity(identity, old.pinnedIdentity))
      throw Error("Conflicting environment pin");
    const kept = old?.routes.find((each) => each.id === route.id);
    if (kept?.endpoint === route.endpoint && old?.pinnedIdentity)
      return { result: undefined, writes: [] };
    const entry = {
      environmentId: identity.id,
      pinnedIdentity: identity,
      preferredRouteId: old?.preferredRouteId ?? route.id,
      routes: [route, ...(old?.routes ?? []).filter((each) => each.id !== route.id)],
    };
    const next = {
      ...current,
      environments: [
        ...current.environments.filter((each) => each.environmentId !== identity.id),
        entry,
      ],
    };
    return {
      result: undefined,
      writes: [{ key: catalogKey, value: encoder.encode(JSON.stringify(next)) }],
    };
  });
}
