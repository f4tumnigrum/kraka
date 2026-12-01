import { WriterExecutorRegistry } from "../executor/executor-registry";
import { InstanceLogins, loginTable } from "../executor/instance-login";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    logins: InstanceLogins;
  }
}
export const logins: WithServices<"logins"> = {
  initialize: {
    order: 32,
    run(store) {
      store.services.logins.recover();
    },
  },
  schema: {
    order: 31,
    run(db) {
      db.exec(loginTable);
    },
  },
  services: {
    order: 31,
    create(store) {
      const registry = new WriterExecutorRegistry(store);
      return { logins: new InstanceLogins(store.db, (id) => registry.current(id)) };
    },
  },
};
