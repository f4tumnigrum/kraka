import { AtSign, FileText } from "lucide-react";
import type { ThreadAttachment, ThreadMention } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { bytesLabel } from "./words";

export function PromptImages({ images }: { readonly images: readonly ThreadAttachment[] }) {
  const text = useText();
  if (images.length === 0) {
    return null;
  }
  return (
    <ul
      data-slot="prompt-images"
      className="m-0 flex max-w-[min(100%,38rem)] list-none flex-wrap justify-end gap-1.5 p-0"
    >
      {images.map((image) => (
        <li key={image.id} className="overflow-hidden rounded-xl ring-1 ring-(--section-edge)">
          {image.url === null ? (
            <span className="flex h-24 w-32 items-center justify-center px-2 text-center text-ui-caption text-muted-foreground">
              {image.name ?? text.timeline.image}
            </span>
          ) : (
            <img
              src={image.url}
              alt={image.name ?? text.timeline.image}
              draggable={false}
              className={
                images.length === 1 ? "max-h-48 max-w-full object-contain" : "size-24 object-cover"
              }
            />
          )}
        </li>
      ))}
    </ul>
  );
}

const chip =
  "inline-flex max-w-full items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-foreground/85";

export function PromptChips({
  files,
  mentions,
}: {
  readonly files: readonly ThreadAttachment[];
  readonly mentions: readonly ThreadMention[];
}) {
  const text = useText();
  const { language } = useTimelineScope();
  if (files.length === 0 && mentions.length === 0) {
    return null;
  }
  return (
    <ul
      data-slot="prompt-chips"
      className="m-0 mt-1.5 flex list-none flex-wrap gap-1 p-0 first:mt-0"
    >
      {mentions.map((mention) => (
        <li key={`${mention.kind}:${mention.target}`} className={`${chip} font-mono text-code`}>
          <AtSign aria-hidden className="size-3 shrink-0 stroke-[1.8] opacity-70" />
          <span className={mention.available ? "truncate" : "truncate line-through opacity-60"}>
            {mention.label}
          </span>
        </li>
      ))}
      {files.map((file) => (
        <li key={file.id} className={`${chip} text-ui-caption`}>
          <FileText aria-hidden className="size-3 shrink-0 stroke-[1.8] opacity-70" />
          <span className="truncate">
            {file.bytes === null
              ? (file.name ?? "")
              : text.timeline.attachment(file.name ?? "", bytesLabel(language, file.bytes))}
          </span>
        </li>
      ))}
    </ul>
  );
}
