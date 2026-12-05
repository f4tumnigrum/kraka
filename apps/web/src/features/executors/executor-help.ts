import type { ExecutorsClient } from "../../platform/contract";

export interface ExecutorHelp {
  readonly client: ExecutorsClient;
  readonly owner: boolean;
  readonly copy: (text: string) => Promise<void>;
  readonly open: (url: string) => void;
}
