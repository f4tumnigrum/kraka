import { markStartupDetail } from "../store/writer-startup-timing";
import { settingTables } from "../settings/setting-store";
import type { StoreFeature } from "../store/store";
export const settings = {
  schema: {
    order: 20,
    run(db) {
      db.exec(settingTables);
      markStartupDetail("db.settings");
    },
  },
} satisfies StoreFeature;
