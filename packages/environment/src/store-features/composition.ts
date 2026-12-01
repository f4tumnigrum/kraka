import * as registry from "./registry";
import type { DirectoryWriter } from "../store/migrations";
import {
  openStoreWith,
  type RecoveryScope,
  type StoreFeature,
  type StoreServices,
} from "../store/store";

// The store runs hooks of the same `order` in the order of this list, and this list is in the
// order of the features' export names, compared by code unit. Renaming a feature can therefore
// change the order of two hooks that share an `order`. store-open-order.test.ts holds the whole
// order as it is.
const features: readonly StoreFeature[] = Object.entries(registry)
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([, feature]) => feature);

type Registered = (typeof registry)[keyof typeof registry];
type Created = ReturnType<Extract<Registered, { services: object }>["services"]["create"]>;
type NamesOf<T> = T extends unknown ? keyof T : never;
/** Names declared on StoreServices that no registered feature creates. Must be never. */
type Uncreated = Exclude<keyof StoreServices, NamesOf<Created>>;
const everyServiceIsCreated: [Uncreated] extends [never] ? true : Uncreated = true;
void everyServiceIsCreated;

/** Opens the environment store with every registered feature. */
export function openStore(writer: DirectoryWriter, recovery?: RecoveryScope) {
  return openStoreWith(writer, features, recovery);
}
