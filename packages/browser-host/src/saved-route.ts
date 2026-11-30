import { connectSavedRoute, type DesktopBridge } from "@kraka/client-runtime";
import type { EnvironmentId, RouteId } from "@kraka/protocol";
import { readBrowserCatalog } from "./storage";

/**
 * Open a saved route of this origin's catalog. An ordinary page has no desktop bridge, so a saved
 * SSH route settles as `unsupported` here. Same-origin rows stay on the direct session path.
 */
export async function openBrowserSavedRoute(input: {
  environmentId: EnvironmentId;
  routeId: RouteId;
}) {
  const loaded = await readBrowserCatalog();
  if (loaded.kind !== "ready") return { kind: "unavailable", ...input } as const;
  const bridge: unknown = Reflect.get(globalThis, "desktop");
  const desktop =
    typeof bridge === "object" && bridge !== null && "connectRoute" in bridge
      ? (bridge as Pick<DesktopBridge, "connectRoute">)
      : undefined;
  return connectSavedRoute(desktop ? { desktop } : {}, loaded.catalog, input);
}
