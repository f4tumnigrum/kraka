import { cn } from "../../lib/utils";
import { raised } from "./repo-chrome";

export interface Segment<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly count?: number;
}

export function Segmented<Value extends string>({
  label,
  value,
  segments,
  onChange,
}: {
  readonly label: string;
  readonly value: Value;
  readonly segments: readonly Segment<Value>[];
  readonly onChange: (value: Value) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      data-slot="segmented"
      className="flex min-w-0 rounded-lg bg-foreground/[0.06] p-0.5"
    >
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <button
            key={segment.value}
            type="button"
            role="tab"
            aria-selected={selected}
            data-tab={segment.value}
            className={cn(
              "inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-3 text-ui-label font-medium outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-ring/60",
              selected
                ? cn(raised, "text-foreground")
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => {
              onChange(segment.value);
            }}
          >
            <span className="min-w-0 truncate">{segment.label}</span>
            {segment.count === undefined || segment.count === 0 ? null : (
              <span className="shrink-0 tabular-nums opacity-60">{String(segment.count)}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
