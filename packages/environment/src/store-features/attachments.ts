import { AttachmentStore, attachmentTables } from "../thread/attachments";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    attachments: AttachmentStore;
  }
}

export const attachments: WithServices<"attachments"> = {
  schema: {
    order: 34,
    run(db) {
      db.exec(attachmentTables);
    },
  },
  services: {
    order: 34,
    create(store) {
      return { attachments: new AttachmentStore(store) };
    },
  },
};
