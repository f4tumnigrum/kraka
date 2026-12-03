import { type ExecutorVariable, variableNameValid } from "@kraka/interface-core";
import { Lock, LockOpen, Variable, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { Section, TextField } from "../../design-system/controls";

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

const cell =
  "min-w-0 font-mono text-code placeholder:font-sans placeholder:text-ui-label md:text-code";
const tool =
  "grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-50 outline-none transition-[opacity,color] duration-100 group-hover/variable:opacity-100 group-focus-within/variable:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring/60 pointer-coarse:opacity-100";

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
  const sent = useRef(
    JSON.stringify(
      variables.map((variable) => ({
        name: variable.name,
        value: variable.value,
        secret: variable.secret,
      })),
    ),
  );
  if (!allowed && variables.length === 0) return null;
  const send = (list: readonly Draft[]): void => {
    const kept = list.filter(ready);
    if (new Set(kept.map((draft) => draft.name)).size !== kept.length) return;
    const next = kept.map((draft) => ({
      name: draft.name,
      value: draft.secret && draft.value === "" ? null : draft.value,
      secret: draft.secret,
    }));
    const signature = JSON.stringify(next);
    if (signature === sent.current) return;
    sent.current = signature;
    void onCommit(next);
  };
  const patch = (key: number, change: Partial<Draft>, commit = false): void => {
    const list = drafts.map((draft) => (draft.key === key ? { ...draft, ...change } : draft));
    setDrafts(list);
    if (commit) send(list);
  };
  return (
    <Section
      icon={Variable}
      title={words.variables}
      data-section="variables"
      action={
        allowed ? (
          <Button
            variant="ghost"
            size="xs"
            className={askQuiet}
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
        ) : undefined
      }
    >
      {drafts.length === 0 ? (
        <p className="flex min-h-(--control-row) items-center px-2.5 text-ui-body text-muted-foreground">
          {words.noVariables}
        </p>
      ) : (
        <ul className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-2.5">
          {drafts.map((draft) => {
            const wrong = draft.name !== "" && !variableNameValid(draft.name);
            return (
              <li
                key={draft.key}
                data-slot="variable-row"
                className="group/variable grid min-w-0 grid-cols-[minmax(0,min(13rem,40%))_minmax(0,1fr)_auto] items-center gap-1.5"
              >
                <TextField
                  aria-label={words.variableName}
                  aria-invalid={wrong || undefined}
                  value={draft.name}
                  placeholder={words.variableName}
                  disabled={!allowed}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className={cn(cell, wrong && "text-destructive ring-2 ring-destructive/40")}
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
                  className={cell}
                  onChange={(event) => {
                    patch(draft.key, { value: event.target.value });
                  }}
                  onBlur={() => {
                    send(drafts);
                  }}
                />
                {allowed ? (
                  <span className="flex items-center">
                    <button
                      type="button"
                      aria-label={words.secret}
                      aria-pressed={draft.secret}
                      title={words.secret}
                      className={cn(tool, draft.secret && "text-foreground opacity-100")}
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
                        draft.name === "" ? words.variableName : draft.name,
                      )}
                      className={tool}
                      onClick={() => {
                        const list = drafts.filter((held) => held.key !== draft.key);
                        setDrafts(list);
                        send(list);
                      }}
                    >
                      <X aria-hidden className="size-3.5 stroke-[1.8]" />
                    </button>
                  </span>
                ) : draft.secret ? (
                  <Lock
                    aria-label={words.secret}
                    className="size-3.5 stroke-[1.8] text-muted-foreground"
                  />
                ) : (
                  <span />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {note === null ? null : (
        <p role="alert" className="px-2.5 pb-2.5 text-ui-caption text-destructive">
          {note}
        </p>
      )}
    </Section>
  );
}
