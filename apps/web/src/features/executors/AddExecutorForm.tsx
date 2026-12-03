import {
  type AddableExecutor,
  type ExecutorAddition,
  type Language,
  launchWords,
  stepView,
} from "@kraka/interface-core";
import { type KeyboardEvent, type RefObject, useId, useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { TextField } from "../../design-system/controls";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { PaletteAction } from "../palette/PaletteAction";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteNote } from "../palette/PaletteNote";
import { CommandLine } from "./CommandLine";
import type { ExecutorHelp } from "./executor-help";
import { stepSentence } from "./executor-words";

function lastWord(path: string): string {
  return (
    path
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ?? path
  );
}

export function AddExecutorForm({
  item,
  help,
  language,
  listId,
  inputRef,
  onAdded,
  onRecheck,
}: {
  readonly item: AddableExecutor | null;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly listId: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onAdded: (instanceId: string) => void;
  readonly onRecheck: () => void;
}) {
  const text = useText();
  const words = text.executors;
  const t = words.adding;
  const another = item !== null && item.instances > 0;
  const [typed, setTyped] = useState(
    item === null ? "" : another ? `${item.name} ${String(item.instances + 1)}` : item.name,
  );
  const [name, setName] = useState("");
  const nameId = useId();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const absent = item !== null && !item.installed;
  const command = item === null ? launchWords(typed) : [];
  const program = command[0];
  const shownName =
    item === null ? (name.trim() === "" ? lastWord(program ?? "") : name.trim()) : typed.trim();
  const reason = busy
    ? t.busy
    : item === null && program === undefined
      ? t.commandNeeded
      : shownName === ""
        ? t.nameNeeded
        : null;
  const addition = (): ExecutorAddition | null => {
    if (item === null) {
      return program === undefined
        ? null
        : { kind: "command", name: shownName, program, launch: command.slice(1) };
    }
    return item.kind === "agent"
      ? { kind: "agent", agentId: item.id, name: shownName }
      : {
          kind: "family",
          family: item.family,
          name: shownName,
          program: null,
          ownAccount: another && item.ownAccount,
        };
  };
  const run = (): void => {
    const sent = addition();
    if (reason !== null || sent === null) return;
    setBusy(true);
    setFailure(null);
    help.client.add(sent).then(onAdded, (error: unknown) => {
      setBusy(false);
      setFailure(explain(text, language, error));
    });
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || event.key !== "Enter") return;
    event.preventDefault();
    if (absent) onRecheck();
    else run();
  };
  const Mark = item === null ? null : familyMarks[item.family];
  const step = item === null ? null : stepView(item.step, help.owner);
  return (
    <PaletteFrame
      input={
        <PaletteInput
          value={absent ? (item?.name ?? "") : typed}
          label={item === null ? t.commandLine : words.name}
          placeholder={item === null ? "my-agent --acp" : words.name}
          listId={`${listId}-none`}
          active={null}
          inputRef={inputRef}
          mono={item === null}
          invalid={failure !== null}
          onChange={(value) => {
            if (absent) return;
            setFailure(null);
            setTyped(value);
          }}
          onKeyDown={keys}
        />
      }
      note={<PaletteNote text={failure} tone="problem" />}
      body={
        <div className="flex min-h-16 min-w-0 flex-col gap-1 px-2 pb-2">
          {item === null ? (
            <label
              htmlFor={nameId}
              className="flex min-h-7 min-w-0 items-center gap-3 text-ui-body text-foreground"
            >
              <span className="shrink-0">{words.name}</span>
              <TextField
                id={nameId}
                value={name}
                placeholder={lastWord(program ?? "")}
                autoComplete="off"
                spellCheck={false}
                className="ml-auto w-[min(16rem,60%)] text-end"
                onChange={(event) => {
                  setName(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.key !== "Enter") return;
                  event.preventDefault();
                  run();
                }}
              />
            </label>
          ) : (
            <div className="flex min-h-7 min-w-0 items-center gap-2 text-ui-body">
              {Mark === null ? null : <Mark className="size-3.5 shrink-0" />}
              <span className="min-w-0 truncate text-foreground">{item.name}</span>
              <span className="ml-auto min-w-0 truncate text-ui-caption text-muted-foreground">
                {absent ? words.states.missing : another ? t.another : item.about}
              </span>
            </div>
          )}
          {absent && step !== null ? (
            <div className="flex min-w-0 flex-col gap-1.5 pt-1">
              <p className="text-ui-caption text-foreground">{stepSentence(text, step, null)}</p>
              {step.command === null ? null : (
                <CommandLine command={step.command} onCopy={help.copy} />
              )}
            </div>
          ) : null}
        </div>
      }
      footer={
        <PaletteFooter
          label={t.keys}
          legend={[
            { keys: "↵", label: absent ? words.checkAgain : words.addConfirm },
            { keys: "esc", label: t.back },
          ]}
          action={
            absent ? (
              <PaletteAction
                label={words.checkAgain}
                reason={null}
                shortcut="Enter"
                onRun={onRecheck}
              />
            ) : (
              <PaletteAction
                label={busy ? t.busy : words.addConfirm}
                reason={reason}
                shortcut="Enter"
                onRun={run}
              />
            )
          }
        />
      }
    />
  );
}
