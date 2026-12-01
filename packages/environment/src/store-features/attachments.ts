import { AttachmentStore, attachmentTables } from "../thread/attachments";
import type { WithServices } from "./types";

export const attachments: WithServices<{ attachments: AttachmentStore }> = {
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
