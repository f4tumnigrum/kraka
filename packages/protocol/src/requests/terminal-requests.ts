import * as v from "valibot";
import { ThreadIdSchema } from "../ids";
import {
  TerminalAckSchema,
  TerminalAddressSchema,
  TerminalAttachSchema,
  TerminalControlRequestSchema,
  TerminalControlSchema,
  TerminalDetachSchema,
  TerminalInputReceiptSchema,
  TerminalOpenSchema,
  TerminalResizeSchema,
  TerminalSessionSchema,
  TerminalWriteSchema,
} from "../terminal";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const terminalMethods = {
  listTerminals: defineRequestMethod(
    "terminal.list",
    "term.view",
    "thread",
    v.strictObject({ threadId: ThreadIdSchema }),
    ["thread.view"],
  ),
  openTerminal: defineRequestMethod("terminal.open", "term.input", "thread", TerminalOpenSchema),
  attachTerminal: defineRequestMethod(
    "terminal.attach",
    "term.view",
    "thread",
    TerminalAttachSchema,
  ),
  requestTerminalControl: defineRequestMethod(
    "terminal.control",
    "term.input",
    "thread",
    TerminalControlRequestSchema,
  ),
  writeTerminal: defineRequestMethod("terminal.write", "term.input", "thread", TerminalWriteSchema),
  resizeTerminal: defineRequestMethod(
    "terminal.resize",
    "term.view",
    "thread",
    TerminalResizeSchema,
  ),
  ackTerminal: defineRequestMethod("terminal.ack", "term.view", "thread", TerminalAckSchema),
  detachTerminal: defineRequestMethod(
    "terminal.detach",
    "term.view",
    "thread",
    TerminalDetachSchema,
  ),
  closeTerminal: defineRequestMethod(
    "terminal.close",
    "term.input",
    "thread",
    TerminalAddressSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const terminalRequestResults = [
  v.strictObject({ kind: v.literal("terminalControl"), control: TerminalControlSchema }),
  v.strictObject({ kind: v.literal("terminalList"), sessions: v.array(TerminalSessionSchema) }),
  v.strictObject({ kind: v.literal("terminalSession"), session: TerminalSessionSchema }),
  v.strictObject({ kind: v.literal("terminalInput"), receipt: TerminalInputReceiptSchema }),
] as const;
