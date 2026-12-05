import type { ExecutorChange, Language } from "@kraka/interface-core";
import { useState } from "react";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import type { ExecutorHelp } from "./executor-help";

export interface ExecutorEdit {
  readonly allowed: boolean;
  readonly failed: (field: string) => string | null;
  readonly apply: (field: string, change: ExecutorChange) => Promise<boolean>;
}

export function useExecutorEdit(
  help: ExecutorHelp,
  instanceId: string,
  allowed: boolean,
  language: Language,
): ExecutorEdit {
  const text = useText();
  const [failure, setFailure] = useState<{ field: string; message: string } | null>(null);
  return {
    allowed,
    failed: (field) => (failure?.field === field ? failure.message : null),
    apply: (field, change) =>
      help.client.change(instanceId, change).then(
        () => {
          setFailure((held) => (held?.field === field ? null : held));
          return true;
        },
        (error: unknown) => {
          setFailure({ field, message: explain(text, language, error) });
          return false;
        },
      ),
  };
}
