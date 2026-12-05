import { ChevronRight } from "lucide-react";
import { memo, type ReactNode } from "react";
import type { DiffFile } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { DiffStat, DiffView } from "./DiffView";

export const ChangeRow = memo(function ChangeRow({
  file,
  open,
  dimmed = false,
  lead,
  onToggle,
}: {
  readonly file: DiffFile;
  readonly open: boolean;
  readonly dimmed?: boolean;
  readonly lead?: ReactNode;
  readonly onToggle: () => void;
}) {
  const at = file.path.lastIndexOf("/");
  const name = file.path.slice(at + 1);
  const folder = at === -1 ? "" : file.path.slice(0, at);
  return (
    <li className="min-w-0" data-slot="change-file" data-open={open ? "" : undefined}>
      <div className="flex h-7 min-w-0 items-center gap-2 px-2">
        {lead}
        <button
          type="button"
          aria-expanded={open}
          title={file.path}
          className="group/file flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={onToggle}
        >
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span
              className={cn(
                "min-w-0 truncate text-ui-caption font-medium text-foreground",
                dimmed && "font-normal text-muted-foreground",
                file.change === "removed" && "line-through decoration-foreground/35",
              )}
            >
              {name}
            </span>
            {folder === "" ? null : (
              <span className="min-w-0 shrink-[100] truncate font-mono text-ui-micro text-muted-foreground/70">
                {folder}
              </span>
            )}
          </span>
          <DiffStat added={file.added} removed={file.removed} />
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 shrink-0 stroke-[1.8] text-muted-foreground/60 transition-transform duration-150 group-hover/file:text-foreground",
              open && "rotate-90",
            )}
          />
        </button>
      </div>
      {open ? (
        <div className="px-1 pt-0.5 pb-1 [&_.diff-view]:rounded-md [&_.diff-view]:bg-card dark:[&_.diff-view]:bg-background/60">
          <DiffView file={file} />
        </div>
      ) : null}
    </li>
  );
});
