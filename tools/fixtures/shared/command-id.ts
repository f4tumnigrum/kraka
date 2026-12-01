import * as v from "valibot";
import { CommandIdSchema, type CommandId } from "@kraka/protocol";

/** A command id: the given text, or a fresh one. */
export function commandId(text: string = crypto.randomUUID()): CommandId {
  return v.parse(CommandIdSchema, text);
}
