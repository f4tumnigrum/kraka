import { terminalSupervisor } from "../terminal/terminal-supervisor";
import type { WriterFeature } from "./types";
export const terminals = {
  register({ store }) {
    terminalSupervisor(store).registerRecovery();
  },
  draining(store) {
    return [terminalSupervisor(store).shutdown()];
  },
} satisfies WriterFeature;
