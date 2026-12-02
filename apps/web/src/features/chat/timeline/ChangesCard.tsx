import { ChevronRight } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { DiffFile, ThreadRound } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { DiffStat, DiffView } from "./DiffView";
import { useOpen } from "./open";
import { useTimelineScope } from "./timeline-context";

const FileRow = memo(function FileRow({
  id,
  file,
}: {
  readonly id: string;
  readonly file: DiffFile;
}) {
  const [open, toggle] = useOpen(`${id}:${file.path}`);
  const at = file.path.lastIndexOf("/");
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        className="group/file flex h-7 w-full min-w-0 items-center gap-2 px-3.5 text-start font-mono text-code outline-none hover:bg-(--control) focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
        onClick={toggle}
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 stroke-[1.8] text-muted-foreground transition-transform duration-150",
            open && "rotate-90",
          )}
        />
        <span className="flex min-w-0 flex-1">
          <span className="min-w-0 shrink truncate text-muted-foreground">
            {at === -1 ? "" : file.path.slice(0, at + 1)}
          </span>
          <span className="shrink-0 text-foreground/90">{file.path.slice(at + 1)}</span>
        </span>
        <DiffStat added={file.added} removed={file.removed} />
      </button>
      {open ? (
        <div className="px-3 pb-2">
          <DiffView file={file} />
        </div>
      ) : null}
    </li>
  );
});

export const ChangesCard = memo(function ChangesCard({ round }: { readonly round: ThreadRound }) {
  const text = useText();
  const { session } = useTimelineScope();
  const changes = round.changes;
  const [open, toggle] = useOpen(`changes:${round.id}`);
  const [files, setFiles] = useState<readonly DiffFile[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || files !== null) {
      return;
    }
    let current = true;
    session.diff(round.id).then(
      (found) => {
        if (current) {
          setFiles(found);
        }
      },
      () => {
        if (current) {
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [open, files, session, round.id]);
  if (changes === null) {
    return null;
  }
  const added = (files ?? []).reduce((sum, file) => sum + file.added, 0);
  const removed = (files ?? []).reduce((sum, file) => sum + file.removed, 0);
  return (
    <section
      data-slot="changes"
      data-open={open ? "" : undefined}
      className="min-w-0 overflow-hidden rounded-xl bg-(--section) ring-1 ring-(--section-edge)"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex h-9 w-full min-w-0 items-center gap-2 px-3.5 text-start text-ui-label text-foreground/90 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
        onClick={toggle}
      >
        <span className="min-w-0 truncate">
          {changes.files === null
            ? text.timeline.viewChanges
            : text.timeline.changedFiles(changes.files)}
        </span>
        {files === null ? null : <DiffStat added={added} removed={removed} />}
        <span className="ml-auto flex shrink-0 items-center gap-1 text-ui-caption text-muted-foreground">
          {open ? text.timeline.hideChanges : text.timeline.viewChanges}
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 stroke-[1.8] transition-transform duration-150",
              open && "rotate-90",
            )}
          />
        </span>
      </button>
      {!open ? null : files === null ? (
        <p className="px-3.5 pb-3 text-ui-caption text-muted-foreground">
          {failed ? text.timeline.diffUnavailable : text.timeline.loading}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col border-t border-(--section-edge) p-0 py-1">
          {files.map((file) => (
            <FileRow key={file.path} id={round.id} file={file} />
          ))}
        </ul>
      )}
    </section>
  );
});
