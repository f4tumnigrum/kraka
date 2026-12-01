import * as v from "valibot";
import { AttachmentReferenceSchema, MessageReferenceSchema } from "./objects";

export const InputContentSchema = v.strictObject({
  text: v.string(),
  references: v.array(MessageReferenceSchema),
  attachments: v.array(AttachmentReferenceSchema),
});

export type InputContent = v.InferOutput<typeof InputContentSchema>;
