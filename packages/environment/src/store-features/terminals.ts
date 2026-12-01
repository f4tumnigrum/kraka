import { TerminalLogStore, terminalSchema } from "../terminal/terminal-store";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    terminals: TerminalLogStore;
  }
}
export const terminals: WithServices<"terminals"> = {
  schema: { order: 50, run: terminalSchema },
  services: {
    order: 50,
    create: (s) => ({ terminals: new TerminalLogStore(s.db, s.writer.stateDirectory) }),
  },
};
