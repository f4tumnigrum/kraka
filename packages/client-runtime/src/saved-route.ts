import type { EnvironmentId, RouteCatalog, RouteId } from "@kraka/protocol";
import type { DesktopBridge } from "./desktop";

type SavedRoute = RouteCatalog["environments"][number]["routes"][number];
type Selection = { environmentId: EnvironmentId; routeId: RouteId };
/**
 * `direct` leaves dialing to the shared route selector. The SSH results name the route only:
 * they never carry a forward address, a host alias or host key material.
 */
export type SavedRouteResult =
  | { kind: "direct"; route: SavedRoute }
  | ({ kind: "ready" | "unavailable" | "unsupported" } & Selection);

/**
 * Open a saved route by its IDs. An SSH route needs the desktop bridge, which owns the tunnel and
 * reports only `ready` or `unavailable`. Without a bridge the result is `unsupported` and settles
 * locally: nothing is dialed and nothing is signed.
 */
export async function connectSavedRoute(
  platform: { desktop?: Pick<DesktopBridge, "connectRoute"> },
  catalog: RouteCatalog,
  input: Selection,
): Promise<SavedRouteResult> {
  const { environmentId, routeId } = input;
  const route = catalog.environments
    .find((entry) => entry.environmentId === environmentId)
    ?.routes.find((row) => row.id === routeId && row.environmentId === environmentId);
  if (!route) return { kind: "unavailable", environmentId, routeId };
  if (route.kind !== "ssh" && route.sshProfileReference === undefined)
    return { kind: "direct", route };
  if (!platform.desktop) return { kind: "unsupported", environmentId, routeId };
  return {
    kind: await platform.desktop.connectRoute({ environmentId, routeId }),
    environmentId,
    routeId,
  };
}
