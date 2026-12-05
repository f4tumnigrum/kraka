import * as v from "valibot";
import { CommandIdSchema, type CommandId } from "@kraka/protocol";

export function commandId(text: string = crypto.randomUUID()): CommandId {
  return v.parse(CommandIdSchema, text);
}
