import {
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type Activity,
  type InputDraft,
  type Language,
  type Staged,
  type Text,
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
import { explain } from "../../../shared/i18n/conversations";
import { readDraft, writeDraft } from "./drafts";
import { stageFiles } from "./staging";
import { type FileSource, type Option, type SlashCommand, useCompletion } from "./useCompletion";

export interface ComposerSeed {
  readonly id: number;
  readonly text: string;
}

export interface ComposerInput {
  readonly text: Text;
  readonly language: Language;
  readonly draftKey: string;
  readonly activity: Activity;
  readonly blocked: string | null;
  readonly locked: string | null;
  readonly autoFocus: boolean;
  readonly commands: readonly SlashCommand[];
  readonly files: FileSource | null;
  readonly seed: ComposerSeed | null;
  readonly onSend: (input: InputDraft, text: string) => Promise<void>;
  readonly onStop: (() => Promise<void>) | undefined;
  readonly reported: { readonly error: unknown } | null;
}

export interface ComposerModel {
  readonly list: string;
  readonly editor: RefObject<HTMLTextAreaElement | null>;
  readonly draft: string;
  readonly segments: ReturnType<typeof segmentsOf>;
  readonly marked: boolean;
  readonly long: boolean;
  readonly staged: readonly Staged[];
  readonly completion: ReturnType<typeof useCompletion>;
  readonly primary: ReturnType<typeof primaryOf>;
  readonly busy: boolean;
  readonly stopping: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly reason: string | null;
  readonly note: string | null;
  readonly type: (event: SyntheticEvent<HTMLTextAreaElement>, next: string) => void;
  readonly follow: (event: SyntheticEvent<HTMLTextAreaElement>) => void;
  readonly blur: () => void;
  readonly keyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly accept: (option: Option) => void;
  readonly attach: (files: readonly File[]) => void;
  readonly detach: (id: string) => void;
  readonly submit: () => void;
}

export function useComposer({
  text,
  language,
  draftKey,
  activity,
  blocked,
  locked,
  autoFocus,
  commands,
  files,
  seed,
  onSend,
  onStop,
  reported,
}: ComposerInput): ComposerModel {
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const [staged, setStaged] = useState<readonly Staged[]>([]);
  const [refused, setRefused] = useState(false);
  const [caret, setCaret] = useState<number | null>(null);
  const [known, setKnown] = useState<ReadonlySet<string>>(() => new Set());
  const editor = useRef<HTMLTextAreaElement>(null);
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

  const seeded = useRef(seed?.id ?? null);
  useEffect(() => {
    if (seed === null || seeded.current === seed.id) {
      return;
    }
    seeded.current = seed.id;
    setDraft(seed.text);
    pending.current = seed.text.length;
    editor.current?.focus();
  }, [seed]);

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

  useEffect(() => {
    if (autoFocus && locked === null) {
      editor.current?.focus({ preventScroll: true });
    }
  }, [autoFocus, locked]);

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

  const attach = (picked: readonly File[]): void => {
    if (picked.length === 0) {
      return;
    }
    stageFiles(picked).then((staging) => {
      setStaged((current) => [...current, ...staging.staged]);
      setRefused(staging.refused > 0);
    }, fail);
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
    onStop().catch(fail);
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
  const shownFailure = failure ?? reported;
  const note =
    shownFailure !== null
      ? text.list.failed(explain(text, language, shownFailure.error))
      : long
        ? text.composer.tooLong
        : refused
          ? text.composer.tooLarge
          : null;

  return {
    list,
    editor,
    draft,
    segments,
    marked,
    long,
    staged,
    completion,
    primary,
    busy,
    stopping,
    disabled,
    label,
    reason,
    note,
    type: (event, next) => {
      setDraft(next);
      follow(event);
    },
    follow,
    blur: () => {
      setCaret(null);
    },
    keyDown,
    accept,
    attach,
    detach: (id) => {
      setStaged((current) => current.filter((item) => item.id !== id));
    },
    submit: () => {
      if (stopping) {
        stop();
      } else {
        send();
      }
    },
  };
}
