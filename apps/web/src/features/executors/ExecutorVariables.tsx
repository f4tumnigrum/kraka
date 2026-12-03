import { type ExecutorVariable, variableNameValid } from "@kraka/interface-core";
import { Lock, LockOpen, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { TextField } from "../../design-system/controls";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";

interface Draft {
  readonly key: number;
  readonly name: string;
  readonly value: string;
  readonly secret: boolean;
  readonly stored: boolean;
}

function ready(draft: Draft): boolean {
  return variableNameValid(draft.name) && (draft.stored || draft.value !== "" || !draft.secret);
}

const icon =
  "grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60";

export function ExecutorVariables({
  variables,
  allowed,
  note,
  onCommit,
}: {
  readonly variables: readonly ExecutorVariable[];
  readonly allowed: boolean;
  readonly note: string | null;
  readonly onCommit: (variables: readonly ExecutorVariable[]) => Promise<boolean>;
}) {
  const text = useText();
  const words = text.executors;
  const [drafts, setDrafts] = useState<readonly Draft[]>(() =>
    variables.map((variable, key) => ({
      key,
      name: variable.name,
      value: variable.value ?? "",
      secret: variable.secret,
      stored: variable.secret && variable.value === null,
    })),
  );
  const [next, setNext] = useState(variables.length);
  const send = (list: readonly Draft[]): void => {
    const kept = list.filter(ready);
    if (new Set(kept.map((draft) => draft.name)).size !== kept.length) return;
    void onCommit(
      kept.map((draft) => ({
        name: draft.name,
        value: draft.secret && draft.value === "" ? null : draft.value,
        secret: draft.secret,
      })),
    );
  };
  const patch = (key: number, change: Partial<Draft>, commit = false): void => {
    const list = drafts.map((draft) => (draft.key === key ? { ...draft, ...change } : draft));
    setDrafts(list);
    if (commit) send(list);
  };
  return (
    <div data-slot="executor-variables" className="flex min-w-0 flex-col rounded-lg px-2.5 py-1.5">
      <div className="flex min-h-[calc(var(--control-row)-0.75rem)] min-w-0 items-center gap-4">
        <span className="min-w-0 flex-1 truncate text-ui-body text-foreground/88">
          {words.variables}
        </span>
        {allowed ? (
          <Button
            variant="ghost"
            size="xs"
            className={cn(askQuiet, "-mr-1.5")}
            onClick={() => {
              setDrafts([
                ...drafts,
                { key: next, name: "", value: "", secret: false, stored: false },
              ]);
              setNext(next + 1);
            }}
          >
            {words.addVariable}
          </Button>
        ) : null}
      </div>
      {drafts.length === 0 ? null : (
        <ul className="m-0 flex min-w-0 list-none flex-col gap-1 p-0 pt-0.5 pb-1">
          {drafts.map((draft) => (
            <li
              key={draft.key}
              data-slot="variable-row"
              className="flex min-w-0 items-center gap-1.5"
            >
              <TextField
                aria-label={words.variableName}
                aria-invalid={draft.name !== "" && !variableNameValid(draft.name)}
                value={draft.name}
                placeholder="NAME"
                disabled={!allowed}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="w-[min(13rem,40%)] shrink-0 font-mono text-code aria-invalid:ring-2 aria-invalid:ring-destructive/50 md:text-code"
                onChange={(event) => {
                  patch(draft.key, { name: event.target.value.trim() });
                }}
                onBlur={() => {
                  send(drafts);
                }}
              />
              <TextField
                aria-label={words.variableValue}
                type={draft.secret ? "password" : "text"}
                value={draft.value}
                placeholder={draft.stored ? words.secretSaved : words.variableValue}
                disabled={!allowed}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="min-w-0 flex-1 font-mono text-code md:text-code"
                onChange={(event) => {
                  patch(draft.key, { value: event.target.value });
                }}
                onBlur={() => {
                  send(drafts);
                }}
              />
              {allowed ? (
                <>
                  <button
                    type="button"
                    aria-label={words.secret}
                    aria-pressed={draft.secret}
                    title={words.secret}
                    className={cn(icon, draft.secret && "text-foreground")}
                    onClick={() => {
                      patch(
                        draft.key,
                        draft.secret
                          ? { secret: false, stored: false, value: "" }
                          : { secret: true },
                        true,
                      );
                    }}
                  >
                    {draft.secret ? (
                      <Lock aria-hidden className="size-3.5 stroke-[1.8]" />
                    ) : (
                      <LockOpen aria-hidden className="size-3.5 stroke-[1.8]" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={words.removeVariable(
                      draft.name === "" ? words.variables : draft.name,
                    )}
                    className={icon}
                    onClick={() => {
                      const list = drafts.filter((held) => held.key !== draft.key);
                      setDrafts(list);
                      send(list);
                    }}
                  >
                    <X aria-hidden className="size-3.5 stroke-[1.8]" />
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {note === null ? null : (
        <p role="alert" className="text-ui-micro text-destructive">
          {note}
        </p>
      )}
    </div>
  );
}
