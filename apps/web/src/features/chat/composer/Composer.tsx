import { ArrowUp, CircleStop, LoaderCircle, Paperclip } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { Kbd } from "../../../components/ui/kbd";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { useReadable } from "../../../hooks/use-readable";
import { cn } from "../../../lib/utils";
import type { Platform } from "../../../platform/contract";
import {
  type Activity,
  type InputPart,
  type Staged,
  draftTextBytes,
  inputOf,
  maxTextBytes,
  primaryOf,
  referencesOf,
  replaceToken,
  segmentsOf,
  sendable,
  sendsOn,
  slashOf,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { explain, phrases } from "../../../shared/i18n/conversations";
import { Attachments } from "./Attachments";
import { composerGlassIntensity } from "./chrome";
import { CompletionList, optionId } from "./CompletionList";
import { useCompletion, type FileSource, type Option, type SlashCommand } from "./useCompletion";
import { readDraft, writeDraft } from "./drafts";
import { stageFiles } from "./staging";

export interface ComposerProps {
  readonly platform: Pick<Platform, "language">;
  readonly draftKey: string;
  readonly placeholder: string;
  readonly activity: Activity;
  readonly blocked: string | null;
  readonly locked: string | null;
  readonly autoFocus?: boolean;
  readonly onSend: (input: readonly InputPart[], text: string) => Promise<void>;
  readonly onStop?: () => Promise<void>;
  readonly top?: ReactNode;
  readonly tools?: ReactNode;
  readonly controls?: ReactNode;
  readonly below?: ReactNode;
  readonly commands?: readonly SlashCommand[];
  readonly files?: FileSource | null;
}

const noCommands: readonly SlashCommand[] = [];

export function Composer({
  platform,
  draftKey,
  placeholder,
  activity,
  blocked,
  locked,
  autoFocus = false,
  onSend,
  onStop,
  top,
  tools,
  controls,
  below,
  commands = noCommands,
  files = null,
}: ComposerProps) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const [staged, setStaged] = useState<readonly Staged[]>([]);
  const [refused, setRefused] = useState(false);
  const [caret, setCaret] = useState<number | null>(null);
  const [known, setKnown] = useState<ReadonlySet<string>>(() => new Set());
  const editor = useRef<HTMLTextAreaElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pending = useRef<number | null>(null);
  const list = useId();
  const references = useMemo(() => referencesOf(draft, known), [draft, known]);
  const slash = slashOf(draft);
  const command =
    slash === null ? undefined : commands.find((candidate) => candidate.name === slash.name);
  const completion = useCompletion({ draft, caret, commands, files });
  const segments = segmentsOf(draft, new Set(commands.map((candidate) => candidate.name)), known);
  const marked = segments.some((segment) => segment.mark !== "plain");
  const bytes = useMemo(() => draftTextBytes(draft), [draft]);
  const canSend = sendable(bytes, staged, references);
  const primary = command === undefined ? primaryOf(activity, canSend) : "send";
  const long = bytes > maxTextBytes;

  useEffect(() => {
    writeDraft(draftKey, draft);
  }, [draftKey, draft]);

  useLayoutEffect(() => {
    const element = editor.current;
    if (element !== null) {
      element.style.height = "0px";
      element.style.height = `${String(element.scrollHeight)}px`;
      const target = pending.current;
      if (target !== null) {
        pending.current = null;
        element.setSelectionRange(target, target);
        setCaret(target);
      }
    }
  }, [draft]);

  const follow = (event: SyntheticEvent<HTMLTextAreaElement>): void => {
    const element = event.currentTarget;
    setCaret(element.selectionStart === element.selectionEnd ? element.selectionStart : null);
  };

  const replace = (next: string, at: number): void => {
    pending.current = at;
    setDraft(next);
  };

  const fail = (error: unknown): void => {
    setFailure({ error });
  };

  const execute = (chosen: SlashCommand, argument: string, rest: string): void => {
    setFailure(null);
    replace(rest, 0);
    Promise.resolve()
      .then(() => chosen.run(argument))
      .catch(fail);
  };

  const accept = (option: Option): void => {
    const trigger = completion.trigger;
    if (trigger === null) {
      return;
    }
    if (option.kind === "command") {
      if (option.command.argument === undefined) {
        const cleared = replaceToken(draft, trigger, "", false);
        execute(option.command, "", cleared.text.trimStart());
        return;
      }
      const next = replaceToken(draft, trigger, `/${option.command.name}`, true);
      replace(next.text, next.caret);
      return;
    }
    const next = replaceToken(
      draft,
      trigger,
      `@${option.path}${option.kind === "dir" ? "/" : ""}`,
      option.kind === "file",
    );
    if (option.kind === "file") {
      setKnown((current) => new Set(current).add(option.path));
    }
    replace(next.text, next.caret);
  };

  useEffect(() => {
    if (autoFocus && locked === null) {
      editor.current?.focus({ preventScroll: true });
    }
  }, [autoFocus, locked]);

  const attach = (files: readonly File[]): void => {
    if (files.length === 0) {
      return;
    }
    stageFiles(files).then(
      (staging) => {
        setStaged((current) => [...current, ...staging.staged]);
        setRefused(staging.refused > 0);
      },
      (error: unknown) => {
        setFailure({ error });
      },
    );
  };
  const send = (): void => {
    if (command !== undefined && slash !== null && locked === null) {
      execute(command, slash.argument, "");
      return;
    }
    if (busy || blocked !== null || locked !== null || !canSend) {
      return;
    }
    const sent = draft;
    const carried = staged;
    setBusy(true);
    setFailure(null);
    setRefused(false);
    onSend(inputOf(sent, carried, references), sent).then(
      () => {
        writeDraft(draftKey, readDraft(draftKey) === sent ? "" : readDraft(draftKey));
        setDraft((current) => (current === sent ? "" : current));
        setStaged((current) => current.filter((item) => !carried.includes(item)));
        setBusy(false);
      },
      (error: unknown) => {
        setFailure({ error });
        setBusy(false);
      },
    );
  };
  const stop = (): void => {
    if (onStop === undefined || primary !== "stop") {
      return;
    }
    setFailure(null);
    onStop().catch((error: unknown) => {
      setFailure({ error });
    });
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const press = {
      key: event.key,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      isComposing: event.nativeEvent.isComposing || event.key === "Process",
    };
    if (completion.open && !press.isComposing) {
      const plain = !press.shiftKey && !press.altKey && !press.ctrlKey && !press.metaKey;
      if (
        (event.key === "ArrowDown" || event.key === "ArrowUp") &&
        plain &&
        completion.options.length > 0
      ) {
        event.preventDefault();
        completion.move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (
        (event.key === "Enter" || event.key === "Tab") &&
        plain &&
        completion.options.length > 0
      ) {
        const option = completion.options[completion.highlighted];
        if (option !== undefined) {
          event.preventDefault();
          accept(option);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        completion.dismiss();
        return;
      }
    }
    if (sendsOn(press)) {
      event.preventDefault();
      send();
    }
  };

  const stopping = primary === "stop" || primary === "stopping";
  const label =
    primary === "send"
      ? text.composer.send
      : primary === "queue"
        ? text.composer.queue
        : primary === "stop"
          ? text.composer.stop
          : text.composer.stopping;
  const reason = stopping ? null : (locked ?? blocked ?? (long ? text.composer.tooLong : null));
  const disabled =
    primary === "stopping" ||
    (stopping
      ? onStop === undefined
      : command === undefined && (busy || reason !== null || !canSend));
  const note =
    failure !== null
      ? text.list.failed(explain(text, language, failure.error))
      : long
        ? text.composer.tooLong
        : refused
          ? text.composer.tooLarge
          : null;

  return (
    <form
      className="flex w-full min-w-0 flex-col gap-1.5"
      data-slot="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (stopping) {
          stop();
        } else {
          send();
        }
      }}
    >
      {top}
      <div className="relative min-w-0" data-slot="composer-stack">
        {completion.open && completion.trigger !== null ? (
          <CompletionList
            id={list}
            kind={completion.trigger.kind}
            options={completion.options}
            highlighted={completion.highlighted}
            status={completion.status}
            explain={(error) => explain(text, language, error)}
            onPick={accept}
            onHover={completion.hover}
          />
        ) : null}
        <LiquidGlass
          intensity={composerGlassIntensity}
          className={cn(
            "z-10 flex min-h-[112px] min-w-0 flex-col overflow-hidden rounded-xl shadow-none! transition-shadow duration-200 ease-out [view-transition-name:composer]",
            locked !== null && "opacity-70",
          )}
          data-slot="composer-card"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              event.preventDefault();
              editor.current?.focus();
            }
          }}
        >
          {staged.length === 0 ? null : (
            <Attachments
              staged={staged}
              onRemove={(id) => {
                setStaged((current) => current.filter((item) => item.id !== id));
              }}
            />
          )}
          <div className="relative flex-1">
            {marked ? (
              <div
                ref={overlay}
                aria-hidden
                data-slot="composer-marks"
                className="pointer-events-none absolute inset-0 overflow-hidden px-4 py-3 text-ui-body break-words whitespace-pre-wrap text-foreground select-none forced-colors:hidden"
              >
                {segments.map((segment, index) =>
                  segment.mark === "plain" ? (
                    <span key={index}>{segment.text}</span>
                  ) : (
                    <span
                      key={index}
                      data-mark={segment.mark}
                      className="rounded-[0.25em] bg-(--highlight)/10 text-(--highlight) [box-decoration-break:clone]"
                    >
                      {segment.text}
                    </span>
                  ),
                )}
                {draft.endsWith("\n") ? " " : null}
              </div>
            ) : null}
            <textarea
              ref={editor}
              rows={2}
              value={draft}
              disabled={locked !== null}
              placeholder={locked ?? placeholder}
              aria-label={text.composer.label}
              aria-invalid={long || undefined}
              aria-autocomplete="list"
              aria-expanded={completion.open}
              aria-controls={completion.open ? list : undefined}
              aria-activedescendant={
                completion.open && completion.options.length > 0
                  ? optionId(list, completion.highlighted)
                  : undefined
              }
              className={cn(
                "scrollbar-none relative max-h-[40vh] min-h-9 w-full resize-none overflow-y-auto bg-transparent px-4 py-3 text-ui-body text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed",
                marked && "text-transparent caret-foreground forced-colors:text-[CanvasText]",
              )}
              onChange={(event) => {
                setDraft(event.target.value);
                follow(event);
              }}
              onSelect={follow}
              onFocus={follow}
              onBlur={() => {
                setCaret(null);
              }}
              onScroll={(event) => {
                if (overlay.current !== null) {
                  overlay.current.scrollTop = event.currentTarget.scrollTop;
                }
              }}
              onKeyDown={keyDown}
              onPaste={(event) => {
                const files = [...event.clipboardData.files];
                if (files.length > 0 && event.clipboardData.getData("text/plain") === "") {
                  event.preventDefault();
                  attach(files);
                }
              }}
            />
          </div>
          {note === null ? null : (
            <p role="alert" className="px-4 pb-1 text-ui-caption text-destructive">
              {note}
            </p>
          )}
          <div
            className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-2.5 pb-2"
            data-slot="composer-footer"
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={text.composer.attach}
                    disabled={locked !== null}
                    className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground/70 transition-[color,scale] duration-150 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/70 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45"
                    onClick={() => {
                      picker.current?.click();
                    }}
                  />
                }
              >
                <Paperclip className="size-3.5 stroke-[1.8]" aria-hidden />
              </TooltipTrigger>
              <TooltipContent side="top">{text.composer.attach}</TooltipContent>
            </Tooltip>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              tabIndex={-1}
              onChange={(event) => {
                attach([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
            <div className="mr-auto flex min-w-0 flex-wrap items-center gap-1">{tools}</div>
            <div className="ml-auto flex min-w-0 items-center gap-1.5">
              {controls}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="submit"
                      aria-label={reason === null ? label : phrases(language, [label, reason])}
                      disabled={disabled}
                      className={cn(
                        "grid size-7 shrink-0 place-items-center rounded-full transition-[background-color,scale] duration-150 outline-none focus-visible:ring-1 focus-visible:ring-ring/70 forced-colors:border forced-colors:border-[CanvasText]",
                        disabled
                          ? "bg-foreground/30 text-background/70"
                          : stopping
                            ? "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/92 active:scale-[0.96] active:bg-destructive/85"
                            : "bg-foreground text-background shadow-xs hover:bg-foreground/92 active:scale-[0.96] active:bg-foreground/85",
                      )}
                    />
                  }
                >
                  {primary === "stopping" || busy ? (
                    <LoaderCircle className="size-4 animate-spin" aria-hidden />
                  ) : stopping ? (
                    <CircleStop className="size-4 stroke-[1.85]" aria-hidden />
                  ) : (
                    <ArrowUp className="size-4 stroke-[2.15]" aria-hidden />
                  )}
                </TooltipTrigger>
                <TooltipContent side="top">
                  {reason ?? label}
                  {reason === null && !stopping ? <Kbd>↵</Kbd> : null}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </LiquidGlass>
        {below === undefined ? null : (
          <div
            className="absolute inset-x-0 top-full z-0 mx-auto w-full rounded-b-xl sm:w-[90%]"
            data-slot="composer-tray"
          >
            {below}
          </div>
        )}
      </div>
    </form>
  );
}
