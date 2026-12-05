import type { Database } from "bun:sqlite";
import { canonicalJson, type DeliveryId } from "@kraka/protocol";
import type { FrozenDelivery } from "./executor-records";

export function freezeDelivery(store: { readonly db: Database }, delivery: FrozenDelivery) {
  const bytes = canonicalJson(delivery);
  const row = store.db
    .query<{ frozen: string | null }, [string]>("SELECT frozen FROM deliveries WHERE id=?")
    .get(delivery.deliveryId);
  if (!row) throw new Error("Unknown delivery");
  if (row.frozen !== null) return row.frozen === bytes ? "unchanged" : "conflict";
  store.db.run("UPDATE deliveries SET frozen=? WHERE id=?", [bytes, delivery.deliveryId]);
  return "stored";
}

export function frozenDelivery(store: { readonly db: Database }, id: DeliveryId): unknown {
  const row = store.db
    .query<{ frozen: string | null }, [string]>("SELECT frozen FROM deliveries WHERE id=?")
    .get(id);
  return row?.frozen ? JSON.parse(row.frozen) : null;
}
