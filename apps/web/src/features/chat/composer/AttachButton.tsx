import { Paperclip } from "lucide-react";
import { useRef } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { useText } from "../../../shared/i18n/text";

export function AttachButton({
  disabled,
  onAttach,
}: {
  readonly disabled: boolean;
  readonly onAttach: (files: readonly File[]) => void;
}) {
  const text = useText();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={text.composer.attach}
              disabled={disabled}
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
          onAttach([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </>
  );
}
