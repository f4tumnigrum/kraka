import { markStartupDetail } from "../store/writer-startup-timing";
import { TodoLedger, todoTables } from "../thread/todo-ledger";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    todos: TodoLedger;
  }
}
export const todos: WithServices<"todos"> = {
  schema: {
    order: 50,
    afterJournal: true,
    run(db) {
      db.exec(todoTables);
    },
  },
  services: {
    order: 20,
    create(store) {
      return { todos: new TodoLedger(store) };
    },
  },
  initialize: {
    order: 10,
    run(store) {
      store.services.todos.recover();
      markStartupDetail("db.todos");
    },
  },
};
