import * as v from "valibot";
import {
  SshProfileSchema,
  sshRemoteOrigin,
  type EnvironmentId,
  type RouteCatalog,
  type SshProfile,
} from "@kraka/protocol";

export type CatalogRoute = RouteCatalog["environments"][number]["routes"][number];

/** The desktop's local profile store. It sits beside the route catalog in the device state. */
export const SSH_PROFILES_KEY = "sshProfiles";
const StoredProfilesSchema = v.strictObject({
  formatVersion: v.literal(1),
  profiles: v.array(SshProfileSchema),
});

export function readSshProfiles(data: Uint8Array | null | undefined): SshProfile[] {
  if (!data) return [];
  return v.parse(StoredProfilesSchema, JSON.parse(new TextDecoder().decode(data))).profiles;
}
export function writeSshProfiles(profiles: readonly SshProfile[]) {
  return new TextEncoder().encode(JSON.stringify({ formatVersion: 1, profiles }));
}

/**
 * A saved profile resolves only for its own environment. A missing reference, a profile of another
 * environment and a row whose origin is not that profile's remote loopback all resolve to nothing.
 */
export function resolveSshProfile(
  profiles: readonly SshProfile[],
  environmentId: EnvironmentId,
  route: CatalogRoute | null,
): SshProfile | null {
  if (
    !route ||
    route.kind !== "ssh" ||
    route.environmentId !== environmentId ||
    route.sshProfileReference === undefined
  )
    return null;
  const profile = profiles.find((item) => item.reference === route.sshProfileReference);
  if (
    !profile ||
    profile.environmentId !== environmentId ||
    route.endpoint !== sshRemoteOrigin(profile)
  )
    return null;
  return profile;
}

/** Add or replace one SSH route and its profile. Existing rows keep their place and order. */
export function planSshRoute(
  profiles: readonly SshProfile[],
  routes: readonly CatalogRoute[],
  environmentId: EnvironmentId,
  route: CatalogRoute,
  input: SshProfile,
) {
  const profile = v.parse(SshProfileSchema, input);
  const taken = profiles.find((item) => item.reference === profile.reference);
  if (profile.environmentId !== environmentId || (taken && taken.environmentId !== environmentId))
    throw Error("SSH profile belongs to another environment");
  if (!resolveSshProfile([profile], environmentId, route))
    throw Error("SSH route does not match its profile");
  const existing = routes.findIndex((item) => item.id === route.id);
  return {
    profiles: [...profiles.filter((item) => item.reference !== profile.reference), profile],
    routes:
      existing < 0 ? [...routes, route] : routes.map((item, i) => (i === existing ? route : item)),
  };
}
