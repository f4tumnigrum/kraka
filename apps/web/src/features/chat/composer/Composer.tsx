import { type ReactNode, useEffect, useState } from "react";
import type { Activity, InputDraft } from "@kraka/interface-core";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { useReadable } from "../../../hooks/use-readable";
import { cn } from "../../../lib/utils";
import type { Platform } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { AttachButton } from "./AttachButton";
import { Attachments } from "./Attachments";
import { composerGlassIntensity } from "./chrome";
import { CompletionList } from "./CompletionList";
import { ComposerEditor } from "./ComposerEditor";
import { SendButton } from "./SendButton";
import { type ComposerSeed, useComposer } from "./useComposer";
import type { FileSource, SlashCommand } from "./useCompletion";
import type { DraftState } from "./warm-trigger";

export interface ComposerProps {
  readonly platform: Pick<Platform, "language">;
  readonly draftKey: string;
  readonly placeholder: string;
  readonly activity: Activity;
  readonly blocked: string | null;
  readonly locked: string | null;
  readonly autoFocus?: boolean;
  readonly onSend: (input: InputDraft, text: string) => Promise<void>;
  readonly onStop?: () => Promise<void>;
  readonly top?: ReactNode;
  readonly tools?: ReactNode;
  readonly controls?: ReactNode;
  readonly below?: ReactNode;
  readonly commands?: readonly SlashCommand[];
  readonly files?: FileSource | null;
  readonly seed?: ComposerSeed | null;
  readonly onCompleting?: (open: boolean) => void;
  readonly failure?: { readonly error: unknown } | null;
  readonly onDraft?: (state: DraftState) => void;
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
  seed = null,
  onCompleting,
  failure = null,
  onDraft,
}: ComposerProps) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const model = useComposer({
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
    reported: failure,
  });
  const { completion } = model;
  const completing = completion.open && completion.trigger !== null;
  useEffect(() => {
    onCompleting?.(completing);
  }, [onCompleting, completing]);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    onDraft?.({ focused, text: model.draft });
  });
  return (
    <form
      className="@container/composer flex w-full min-w-0 flex-col gap-1.5"
      data-slot="composer"
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={(event) => {
        if (
          !(
            event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
          )
        )
          setFocused(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        model.submit();
      }}
    >
      {top}
      <div className="relative min-w-0" data-slot="composer-stack">
        {completing && completion.trigger !== null ? (
          <CompletionList
            id={model.list}
            kind={completion.trigger.kind}
            options={completion.options}
            highlighted={completion.highlighted}
            status={completion.status}
            explain={(error) => explain(text, language, error)}
            onPick={model.accept}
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
              model.editor.current?.focus();
            }
          }}
        >
          {model.staged.length === 0 ? null : (
            <Attachments staged={model.staged} onRemove={model.detach} />
          )}
          <ComposerEditor model={model} placeholder={placeholder} locked={locked} />
          {model.note === null ? null : (
            <p role="alert" className="px-4 pb-1 text-ui-caption text-destructive">
              {model.note}
            </p>
          )}
          <div
            className="flex min-w-0 items-center gap-x-1.5 pr-2 pb-2 pl-2.5"
            data-slot="composer-footer"
          >
            <AttachButton disabled={locked !== null} onAttach={model.attach} />
            <div className="mr-auto flex min-w-0 items-center gap-1">{tools}</div>
            <div className="ml-auto flex min-w-0 shrink items-center gap-1.5">
              {controls}
              <SendButton model={model} language={language} />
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
