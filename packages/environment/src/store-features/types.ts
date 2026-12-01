import type { Database } from "bun:sqlite";
import type { EnvironmentStore } from "../store/store";
import type { RecoveryScope } from "../thread/input-store";

// Schema and initialization hooks run inside the single openStore transaction.
export interface StoreFeature {
  schema?: { order: number; afterJournal?: boolean; run(db: Database): void };
  services?: { order: number; create(store: EnvironmentStore): object };
  initialize?: { order: number; run(store: EnvironmentStore, recovery?: RecoveryScope): void };
}

export interface WithServices<S extends object> extends StoreFeature {
  services: { order: number; create(store: EnvironmentStore): S };
}
