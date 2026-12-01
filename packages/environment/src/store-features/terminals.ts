import { TerminalLogStore, terminalSchema } from "../terminal/terminal-store";
import type { WithServices } from "./types";
export const terminals: WithServices<{ terminals: TerminalLogStore }> = {
  schema: { order: 50, run: terminalSchema },
  services: {
    order: 50,
    create: (s) => ({ terminals: new TerminalLogStore(s.db, s.writer.stateDirectory) }),
  },
};
