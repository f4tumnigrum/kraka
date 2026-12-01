import type { Database } from "bun:sqlite";
import { canonicalJson, type DeliveryId } from "@kraka/protocol";
import type { FrozenDelivery } from "./executor-records";

// A delivery is frozen once, before its input is written to the executor: what was sent can
// then be read back unchanged, whatever happens to the message afterwards.

/**
 * Freezes a delivery in its row. "stored" the first time, "unchanged" when the same delivery is
 * frozen there already, "conflict" when a different one is. Throws for a delivery with no row.
 */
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

/** The delivery as it was frozen, not yet checked against a schema. Null when none was. */
export function frozenDelivery(store: { readonly db: Database }, id: DeliveryId): unknown {
  const row = store.db
    .query<{ frozen: string | null }, [string]>("SELECT frozen FROM deliveries WHERE id=?")
    .get(id);
  return row?.frozen ? JSON.parse(row.frozen) : null;
}
