import type { NativeImportHooks } from "../session/native-session-import";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    nativeImportHooks: NativeImportHooks;
  }
}
export const nativeImports = {
  services: {
    order: 36,
    create() {
      const nativeImportHooks: NativeImportHooks = { beforeSourceInsert: null, committed: null };
      return { nativeImportHooks };
    },
  },
  schema: {
    order: 36,
    run(db) {
      db.exec(`
    CREATE TABLE IF NOT EXISTS native_imports(key TEXT PRIMARY KEY,thread TEXT NOT NULL UNIQUE,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS native_import_messages(key TEXT NOT NULL,native TEXT NOT NULL,position INTEGER NOT NULL,message TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(key,native));
  `);
    },
  },
} satisfies WithServices<"nativeImportHooks">;
