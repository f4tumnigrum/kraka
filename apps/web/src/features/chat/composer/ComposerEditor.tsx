import { useRef } from "react";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { optionId } from "./CompletionList";
import type { ComposerModel } from "./useComposer";

export function ComposerEditor({
  model,
  placeholder,
  locked,
}: {
  readonly model: ComposerModel;
  readonly placeholder: string;
  readonly locked: string | null;
}) {
  const text = useText();
  const overlay = useRef<HTMLDivElement>(null);
  const { completion, draft, list, marked } = model;
  return (
    <div className="relative flex-1" data-slot="composer-editor">
      {marked ? (
        <div
          ref={overlay}
          aria-hidden
          data-slot="composer-marks"
          className="pointer-events-none absolute inset-0 overflow-hidden px-4 py-3 text-ui-body break-words whitespace-pre-wrap text-foreground select-none forced-colors:hidden"
        >
          {model.segments.map((segment, index) =>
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
        ref={model.editor}
        rows={2}
        value={draft}
        disabled={locked !== null}
        placeholder={locked ?? placeholder}
        aria-label={text.composer.label}
        aria-invalid={model.long || undefined}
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
          model.type(event, event.target.value);
        }}
        onSelect={model.follow}
        onFocus={model.follow}
        onBlur={model.blur}
        onScroll={(event) => {
          if (overlay.current !== null) {
            overlay.current.scrollTop = event.currentTarget.scrollTop;
          }
        }}
        onKeyDown={model.keyDown}
        onPaste={(event) => {
          const files = [...event.clipboardData.files];
          if (files.length > 0 && event.clipboardData.getData("text/plain") === "") {
            event.preventDefault();
            model.attach(files);
          }
        }}
      />
    </div>
  );
}
