import * as v from "valibot";
import {
  canonicalHttpOrigin,
  EnvironmentIdSchema,
  migrateRouteCatalog,
  RouteIdSchema,
  sanitizeMachineLabel,
  sshRemoteOrigin,
  type EnvironmentId,
  type EnvironmentIdentity,
  type Route,
  type RouteCatalog,
  type SshProfile,
} from "@kraka/protocol";
import {
  orderedCatalogRoutes,
  sameEnvironmentIdentity,
  type TransactionalState,
} from "@kraka/client-runtime";
import { cleanMachineName, sshDestinationText } from "@kraka/interface-core";
import {
  planSshRoute,
  readSshProfiles,
  resolveSshProfile,
  SSH_PROFILES_KEY,
  writeSshProfiles,
  type CatalogRoute,
} from "../ssh-profiles";
import { sshRouteId } from "./ssh-tunnel";

export interface RemoteRecord {
  readonly environmentId: EnvironmentId;
  readonly localName: string | null;
  readonly hostLabel: string | null;
  readonly origin: string | null;
  readonly ssh: string | null;
}

export interface MachineBook {
  readonly localName: string | null;
  readonly remotes: readonly RemoteRecord[];
}

const bookKey = "machines";
const catalogKey = "routeCatalog";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const NameSchema = v.nullable(v.pipe(v.string(), v.maxLength(256)));
const BookSchema = v.strictObject({
  format: v.literal(1),
  localName: NameSchema,
  remotes: v.array(
    v.strictObject({
      environmentId: EnvironmentIdSchema,
      localName: NameSchema,
      hostLabel: NameSchema,
    }),
  ),
});
type StoredBook = v.InferOutput<typeof BookSchema>;
const emptyBook: StoredBook = { format: 1, localName: null, remotes: [] };

function bookOf(data: Uint8Array | null): StoredBook {
  if (data === null) return emptyBook;
  const parsed = v.safeParse(BookSchema, JSON.parse(decoder.decode(data)));
  if (!parsed.success) throw Error("Desktop machine list unavailable");
  return parsed.output;
}

function catalogOf(data: Uint8Array | null): RouteCatalog {
  const result = migrateRouteCatalog(data ? JSON.parse(decoder.decode(data)) : null);
  if (result.kind !== "ready") throw Error("Desktop route catalog unavailable");
  return result.catalog;
}

function encoded(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

function originOf(catalog: RouteCatalog, environmentId: EnvironmentId): string | null {
  const entry = catalog.environments.find((each) => each.environmentId === environmentId);
  const first = entry ? orderedCatalogRoutes(entry)[0] : undefined;
  return first === undefined || first.kind === "ssh" ? null : first.endpoint;
}

function profileIn(
  catalog: RouteCatalog,
  profiles: readonly SshProfile[],
  environmentId: EnvironmentId,
): SshProfile | null {
  const entry = catalog.environments.find((each) => each.environmentId === environmentId);
  const route = entry?.routes.find((each) => each.id === sshRouteId(environmentId)) ?? null;
  return resolveSshProfile(profiles, environmentId, route);
}

export function sshText(profile: Pick<SshProfile, "hostAlias" | "user" | "port">): string {
  return sshDestinationText({
    user: profile.user ?? null,
    host: profile.hostAlias,
    port: profile.port ?? null,
  });
}

export function sshRoute(profile: SshProfile): CatalogRoute {
  return {
    id: sshRouteId(profile.environmentId),
    environmentId: profile.environmentId,
    kind: "ssh",
    endpoint: sshRemoteOrigin(profile),
    status: { kind: "untested" },
    sshProfileReference: profile.reference,
  };
}

export function remoteRoute(identity: EnvironmentIdentity, origin: string): Route | null {
  const endpoint = canonicalHttpOrigin(origin, URL);
  if (endpoint === null) return null;
  return {
    id: v.parse(RouteIdSchema, `${identity.id}-address`),
    environmentId: identity.id,
    kind: new URL(endpoint).hostname.endsWith(".ts.net") ? "userMesh" : "lan",
    endpoint,
    status: { kind: "untested" },
  };
}

export async function readMachineBook(state: TransactionalState): Promise<MachineBook> {
  const [book, catalog, saved] = await Promise.all([
    state.read(bookKey),
    state.read(catalogKey),
    state.read(SSH_PROFILES_KEY),
  ]);
  const stored = bookOf(book);
  const routes = catalogOf(catalog);
  const profiles = readSshProfiles(saved);
  return {
    localName: stored.localName,
    remotes: stored.remotes.map((each) => {
      const profile = profileIn(routes, profiles, each.environmentId);
      return {
        ...each,
        origin: originOf(routes, each.environmentId),
        ssh: profile === null ? null : sshText(profile),
      };
    }),
  };
}

export async function readSshProfile(
  state: TransactionalState,
  environmentId: EnvironmentId,
): Promise<SshProfile | null> {
  const [catalog, saved] = await Promise.all([
    state.read(catalogKey),
    state.read(SSH_PROFILES_KEY),
  ]);
  return profileIn(catalogOf(catalog), readSshProfiles(saved), environmentId);
}

export async function moveSshPort(
  state: TransactionalState,
  environmentId: EnvironmentId,
  remotePort: number,
): Promise<SshProfile | null> {
  return state.transact([catalogKey, SSH_PROFILES_KEY], ([catalogData, saved]) => {
    const catalog = catalogOf(catalogData ?? null);
    const profiles = readSshProfiles(saved);
    const profile = profileIn(catalog, profiles, environmentId);
    if (profile === null) return { result: null, writes: [] };
    if (profile.remotePort === remotePort) return { result: profile, writes: [] };
    const moved: SshProfile = { ...profile, remotePort };
    const entry = catalog.environments.find((each) => each.environmentId === environmentId);
    if (!entry) return { result: null, writes: [] };
    const plan = planSshRoute(profiles, entry.routes, environmentId, sshRoute(moved), moved);
    const next = {
      ...catalog,
      environments: catalog.environments.map((each) =>
        each === entry ? { ...entry, routes: plan.routes } : each,
      ),
    };
    return {
      result: moved,
      writes: [
        { key: catalogKey, value: encoded(next) },
        { key: SSH_PROFILES_KEY, value: writeSshProfiles(plan.profiles) },
      ],
    };
  });
}

export async function remoteRoutes(
  state: TransactionalState,
  identity: EnvironmentIdentity,
): Promise<Route[]> {
  const entry = catalogOf(await state.read(catalogKey)).environments.find(
    (each) => each.environmentId === identity.id,
  );
  if (!entry?.pinnedIdentity || !sameEnvironmentIdentity(entry.pinnedIdentity, identity)) return [];
  return orderedCatalogRoutes(entry)
    .filter(
      (route) =>
        route.kind !== "local" && route.kind !== "ssh" && route.sshProfileReference === undefined,
    )
    .map(({ sshProfileReference: _, ...route }) => route);
}

export async function addRemote(
  state: TransactionalState,
  identity: EnvironmentIdentity,
  route: Route | CatalogRoute,
  profile: SshProfile | null = null,
): Promise<void> {
  await state.transact(
    [bookKey, catalogKey, SSH_PROFILES_KEY],
    ([bookData, catalogData, saved]) => {
      const book = bookOf(bookData ?? null);
      const catalog = catalogOf(catalogData ?? null);
      const old = catalog.environments.find((each) => each.environmentId === identity.id);
      if (old?.pinnedIdentity && !sameEnvironmentIdentity(identity, old.pinnedIdentity))
        throw Error("Conflicting environment pin");
      const kept = (old?.routes ?? []).filter((each) => each.id !== route.id);
      const plan =
        profile === null
          ? null
          : planSshRoute(readSshProfiles(saved), kept, identity.id, route, profile);
      const entry = {
        environmentId: identity.id,
        pinnedIdentity: identity,
        preferredRouteId: route.id,
        routes: [route, ...kept],
      };
      const known = book.remotes.find((each) => each.environmentId === identity.id);
      const nextBook: StoredBook = {
        ...book,
        remotes: known
          ? book.remotes
          : [...book.remotes, { environmentId: identity.id, localName: null, hostLabel: null }],
      };
      const nextCatalog = {
        ...catalog,
        environments: [
          ...catalog.environments.filter((each) => each.environmentId !== identity.id),
          entry,
        ],
      };
      return {
        result: undefined,
        writes: [
          { key: bookKey, value: encoded(nextBook) },
          { key: catalogKey, value: encoded(nextCatalog) },
          ...(plan === null
            ? []
            : [{ key: SSH_PROFILES_KEY, value: writeSshProfiles(plan.profiles) }]),
        ],
      };
    },
  );
}

export async function removeRemote(
  state: TransactionalState,
  environmentId: EnvironmentId,
): Promise<void> {
  await state.transact(
    [bookKey, catalogKey, SSH_PROFILES_KEY],
    ([bookData, catalogData, saved]) => {
      const book = bookOf(bookData ?? null);
      const catalog = catalogOf(catalogData ?? null);
      const profiles = readSshProfiles(saved);
      return {
        result: undefined,
        writes: [
          {
            key: SSH_PROFILES_KEY,
            value: writeSshProfiles(
              profiles.filter((each) => each.environmentId !== environmentId),
            ),
          },
          {
            key: bookKey,
            value: encoded({
              ...book,
              remotes: book.remotes.filter((each) => each.environmentId !== environmentId),
            }),
          },
          {
            key: catalogKey,
            value: encoded({
              ...catalog,
              environments: catalog.environments.filter(
                (each) => each.environmentId !== environmentId,
              ),
            }),
          },
        ],
      };
    },
  );
}

async function editBook(
  state: TransactionalState,
  edit: (book: StoredBook) => StoredBook | null,
): Promise<boolean> {
  return state.transact([bookKey], ([data]) => {
    const book = bookOf(data ?? null);
    const next = edit(book);
    if (next === null) return { result: false, writes: [] };
    return { result: true, writes: [{ key: bookKey, value: encoded(next) }] };
  });
}

export async function renameMachine(
  state: TransactionalState,
  environmentId: EnvironmentId | null,
  name: string | null,
): Promise<boolean> {
  const clean = name === null ? null : cleanMachineName(name);
  return editBook(state, (book) => {
    if (environmentId === null) return { ...book, localName: clean };
    if (!book.remotes.some((each) => each.environmentId === environmentId)) return null;
    return {
      ...book,
      remotes: book.remotes.map((each) =>
        each.environmentId === environmentId ? { ...each, localName: clean } : each,
      ),
    };
  });
}

export async function noteHostLabel(
  state: TransactionalState,
  environmentId: EnvironmentId,
  label: string | null,
): Promise<boolean> {
  const clean = label === null ? null : (sanitizeMachineLabel(label) ?? null);
  return editBook(state, (book) => {
    const known = book.remotes.find((each) => each.environmentId === environmentId);
    if (!known || known.hostLabel === clean) return null;
    return {
      ...book,
      remotes: book.remotes.map((each) =>
        each.environmentId === environmentId ? { ...each, hostLabel: clean } : each,
      ),
    };
  });
}
