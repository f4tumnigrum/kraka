import { useState } from "react";
import {
  type Conversation,
  type Environment,
  type Language,
  choiceOf,
} from "@kraka/interface-core";
import type { EnvironmentAccess } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { executorName } from "./BindingMenu";

export function HandoffNotice({
  id,
  platform,
  environment,
  conversation,
  language,
}: {
  readonly id: string;
  readonly platform: EnvironmentAccess<"cancelHandoff">;
  readonly environment: Environment;
  readonly conversation: Conversation | undefined;
  readonly language: Language;
}) {
  const text = useText();
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const pending = conversation?.handoff_seq;
  if (conversation === undefined || pending === undefined) {
    return failure === null ? null : (
      <p role="alert" className="mb-1.5 text-ui-caption text-destructive">
        {explain(text, language, failure.error)}
      </p>
    );
  }
  const current = choiceOf(conversation);
  return (
    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-ui-caption text-muted-foreground">
      <span role="status">
        {text.handoff.pending(
          current === null
            ? text.composer.binding
            : executorName(
                text,
                current,
                environment.executors.find((row) => row.executor === current.executor),
              ),
        )}
      </span>
      <button
        type="button"
        className="rounded-sm text-foreground hover:underline focus-visible:outline-ring"
        onClick={() => {
          setFailure(null);
          platform.environment.cancelHandoff(id, pending).catch((error: unknown) => {
            setFailure({ error });
          });
        }}
      >
        {text.handoff.cancel}
      </button>
      {failure === null ? null : (
        <p role="alert" className="w-full text-destructive">
          {explain(text, language, failure.error)}
        </p>
      )}
    </div>
  );
}
