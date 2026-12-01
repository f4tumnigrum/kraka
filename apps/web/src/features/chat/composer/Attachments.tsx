import { FileText, X } from "lucide-react";
import { type Staged, isImage } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";

const tile = "size-16 overflow-hidden rounded-lg border border-foreground/10 bg-foreground/[0.04]";

export function Attachments({
  staged,
  onRemove,
}: {
  readonly staged: readonly Staged[];
  readonly onRemove: (id: string) => void;
}) {
  const text = useText();
  return (
    <ul className="m-0 flex list-none flex-wrap gap-2 px-3 pt-3" data-slot="composer-attachments">
      {staged.map((item) => (
        <li key={item.id} className="group/chip relative shrink-0" title={item.name}>
          {isImage(item.media) ? (
            <img
              src={`data:${item.media};base64,${item.data}`}
              alt={item.name}
              draggable={false}
              className={`${tile} object-cover`}
            />
          ) : (
            <div className={`${tile} flex flex-col items-center justify-center gap-1`}>
              <FileText className="size-5 stroke-[1.5] text-foreground/60" aria-hidden />
              <span className="max-w-full truncate px-1 text-ui-nano text-foreground/60">
                {item.name}
              </span>
            </div>
          )}
          <button
            type="button"
            aria-label={text.composer.detach(item.name)}
            className="absolute top-0.5 right-0.5 z-10 rounded-full bg-background/80 p-0.5 text-foreground/70 opacity-0 shadow-sm transition outline-none group-hover/chip:opacity-100 hover:text-foreground focus-visible:opacity-100 forced-colors:border forced-colors:border-[CanvasText] forced-colors:opacity-100"
            onClick={() => {
              onRemove(item.id);
            }}
          >
            <X className="size-3 stroke-2" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
