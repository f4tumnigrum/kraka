import * as registry from "./registry";
import type { DirectoryWriter } from "../store/migrations";
import {
  openStoreWith,
  type RecoveryScope,
  type StoreFeature,
  type StoreServices,
} from "../store/store";

const features: readonly StoreFeature[] = Object.entries(registry)
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([, feature]) => feature);

type Registered = (typeof registry)[keyof typeof registry];
type Created = ReturnType<Extract<Registered, { services: object }>["services"]["create"]>;
type NamesOf<T> = T extends unknown ? keyof T : never;
type Uncreated = Exclude<keyof StoreServices, NamesOf<Created>>;
const everyServiceIsCreated: [Uncreated] extends [never] ? true : Uncreated = true;
void everyServiceIsCreated;

export function openStore(writer: DirectoryWriter, recovery?: RecoveryScope) {
  return openStoreWith(writer, features, recovery);
}
