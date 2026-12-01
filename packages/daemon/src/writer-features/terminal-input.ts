import { terminalInputs } from "../terminal/terminal-input";
import type { WriterFeature } from "./types";
export const terminalInput = {
  // Listen before recovery or a request can start a shell, so every live PTY has its input writer.
  register({ store }) {
    terminalInputs(store);
  },
} satisfies WriterFeature;
