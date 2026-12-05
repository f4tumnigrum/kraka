import { terminalInputs } from "../terminal/terminal-input";
import type { WriterFeature } from "./types";
export const terminalInput = {
  register({ store }) {
    terminalInputs(store);
  },
} satisfies WriterFeature;
