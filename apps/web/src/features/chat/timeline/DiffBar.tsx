import { cn } from "../../../lib/utils";

export function DiffBar({
  added,
  removed,
  share = 1,
  className,
}: {
  readonly added: number;
  readonly removed: number;
  readonly share?: number;
  readonly className?: string;
}) {
  const total = added + removed;
  return (
    <span
      aria-hidden
      data-slot="diff-bar"
      className={cn("flex h-0.5 overflow-hidden rounded-sm bg-foreground/[0.07]", className)}
    >
      {total === 0 ? null : (
        <span
          className="flex h-full gap-px"
          style={{ width: `${String(Math.max(0.08, Math.min(1, share)) * 100)}%` }}
        >
          {added === 0 ? null : (
            <span
              className="h-full rounded-sm bg-(--syntax-inserted) opacity-75"
              style={{ flexGrow: added }}
            />
          )}
          {removed === 0 ? null : (
            <span
              className="h-full rounded-sm bg-(--syntax-deleted) opacity-75"
              style={{ flexGrow: removed }}
            />
          )}
        </span>
      )}
    </span>
  );
}
