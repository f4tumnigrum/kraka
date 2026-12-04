import * as v from "valibot";
import {
  canonicalHttpOrigin,
  EnvironmentIdSchema,
  migrateRouteCatalog,
  RouteIdSchema,
  sanitizeMachineLabel,
  type EnvironmentId,
  type EnvironmentIdentity,
  type Route,
  type RouteCatalog,
} from "@kraka/protocol";
import {
  orderedCatalogRoutes,
  sameEnvironmentIdentity,
  type TransactionalState,
} from "@kraka/client-runtime";
import { cleanMachineName } from "@kraka/interface-core";

export interface RemoteRecord {
  readonly environmentId: EnvironmentId;
  readonly localName: string | null;
  readonly hostLabel: string | null;
  readonly origin: string | null;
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
  return entry ? (orderedCatalogRoutes(entry)[0]?.endpoint ?? null) : null;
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
  const [book, catalog] = await Promise.all([state.read(bookKey), state.read(catalogKey)]);
  const stored = bookOf(book);
  const routes = catalogOf(catalog);
  return {
    localName: stored.localName,
    remotes: stored.remotes.map((each) => ({
      ...each,
      origin: originOf(routes, each.environmentId),
    })),
  };
}

export async function remoteRoutes(
  state: TransactionalState,
  identity: EnvironmentIdentity,
): Promise<Route[]> {
  const entry = catalogOf(await state.read(catalogKey)).environments.find(
    (each) => each.environmentId === identity.id,
  );
  if (!entry?.pinnedIdentity || !sameEnvironmentIdentity(entry.pinnedIdentity, identity)) return [];
  return orderedCatalogRoutes(entry).filter((route) => route.kind !== "local");
}

export async function addRemote(
  state: TransactionalState,
  identity: EnvironmentIdentity,
  route: Route,
): Promise<void> {
  await state.transact([bookKey, catalogKey], ([bookData, catalogData]) => {
    const book = bookOf(bookData ?? null);
    const catalog = catalogOf(catalogData ?? null);
    const old = catalog.environments.find((each) => each.environmentId === identity.id);
    if (old?.pinnedIdentity && !sameEnvironmentIdentity(identity, old.pinnedIdentity))
      throw Error("Conflicting environment pin");
    const entry = {
      environmentId: identity.id,
      pinnedIdentity: identity,
      preferredRouteId: route.id,
      routes: [route, ...(old?.routes ?? []).filter((each) => each.id !== route.id)],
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
      ],
    };
  });
}

export async function removeRemote(
  state: TransactionalState,
  environmentId: EnvironmentId,
): Promise<void> {
  await state.transact([bookKey, catalogKey], ([bookData, catalogData]) => {
    const book = bookOf(bookData ?? null);
    const catalog = catalogOf(catalogData ?? null);
    return {
      result: undefined,
      writes: [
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
  });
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
