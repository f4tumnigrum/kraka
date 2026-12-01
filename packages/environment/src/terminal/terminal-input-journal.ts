import type { Database } from "bun:sqlite";
import { readReceipt } from "../store/first-send-store";
import type { TerminalInputJournal } from "./terminal-input";
import type { TerminalLogStore } from "./terminal-store";

/** Terminal sessions come from the terminal log. Input commands share the ledger of every signed command. */
export function terminalInputJournal(store: {
  db: Database;
  services: { terminals: TerminalLogStore };
}): TerminalInputJournal {
  return {
    session: (address) => store.services.terminals.get(address),
    transition: (address, event) => store.services.terminals.transition(address, event),
    receipt: (actor, commandId) => readReceipt(store.db, actor, commandId),
    reserve(actor, commandId, intent, receipt) {
      store.db.run("INSERT INTO receipts(actor,command,intent,data) VALUES(?,?,?,?)", [
        actor,
        commandId,
        intent,
        JSON.stringify(receipt),
      ]);
    },
    settle(actor, commandId, receipt) {
      store.db.run("UPDATE receipts SET data=? WHERE actor=? AND command=?", [
        JSON.stringify(receipt),
        actor,
        commandId,
      ]);
    },
  };
}
