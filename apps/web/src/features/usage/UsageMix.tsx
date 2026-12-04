import { label, note, swatch } from "./usage-chrome";

const strengths = [82, 52, 30, 16, 9];

function inkAt(index: number): string {
  return `color-mix(in oklab, var(--foreground) ${String(strengths[index] ?? 9)}%, transparent)`;
}

export interface MixPart {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly share: number;
  readonly percent: string;
}

export function UsageMix({
  title,
  parts,
}: {
  readonly title: string;
  readonly parts: readonly MixPart[];
}) {
  const ranked = [...parts].sort((a, b) => b.share - a.share);
  return (
    <div data-slot="usage-mix" className="flex min-w-0 flex-col gap-3">
      <p className={label}>{title}</p>
      <div aria-hidden className="flex h-[2px] min-w-0 gap-1">
        {ranked.map((part, index) => (
          <span
            key={part.key}
            className="h-full min-w-[3px] basis-0 rounded-full transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none"
            style={{ flexGrow: part.share, background: inkAt(index) }}
          />
        ))}
      </div>
      <ul className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(5.75rem,1fr))] gap-x-4 gap-y-3">
        {ranked.map((part, index) => (
          <li key={part.key} className="flex min-w-0 flex-col gap-0.5">
            <span className={`${note} flex min-w-0 items-center gap-1.5`}>
              <span aria-hidden className={swatch} style={{ background: inkAt(index) }} />
              <span className="min-w-0 truncate">{part.label}</span>
            </span>
            <span className="flex min-w-0 items-baseline gap-1.5 text-ui-caption tabular-nums">
              <span className="font-medium text-foreground">{part.value}</span>
              <span className="text-muted-foreground/75">{part.percent}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
