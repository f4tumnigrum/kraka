import type { Language } from "@kraka/interface-core";
import { figureParts } from "./usage-format";

export function UsageFigure({
  language,
  kind,
  value,
}: {
  readonly language: Language;
  readonly kind: "money" | "tokens";
  readonly value: number;
}) {
  return (
    <p
      data-slot="usage-figure"
      className="flex items-baseline text-[2.5rem] leading-none font-semibold tracking-[-0.03em] text-foreground tabular-nums"
    >
      {figureParts(language, kind, value).map((part, index) =>
        part.minor ? (
          <span
            key={`${String(index)}:${part.text}`}
            className="text-[1.375rem] font-medium tracking-normal text-foreground/45"
          >
            {part.text}
          </span>
        ) : (
          <span key={`${String(index)}:${part.text}`}>{part.text}</span>
        ),
      )}
    </p>
  );
}
