import { ArrowDownToLine, ChevronDown, GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import { type Language, type RepoBranch, type RepoStatus, headName } from "@kraka/interface-core";
import { MenuSurface } from "../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { cn } from "../../lib/utils";
import type { ThreadSession } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { BranchMenu } from "./BranchMenu";
import { menuItem } from "./repo-chrome";

type BranchSession = Pick<
  ThreadSession,
  "branches" | "createBranch" | "checkoutBranch" | "pullBranch"
>;

export function BranchChip({
  session,
  status,
  busy,
  language,
}: {
  readonly session: BranchSession;
  readonly status: Extract<RepoStatus, { kind: "ready" }>;
  readonly busy: boolean;
  readonly language: Language;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<readonly RepoBranch[] | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const current = headName(status);
  const label =
    status.head.kind === "branch"
      ? status.head.name
      : text.repo.detached(status.head.tip.slice(0, 7));
  const behind = status.remote?.behind ?? 0;
  const ahead = status.remote?.ahead ?? 0;
  const drift = [
    ahead > 0 ? text.repo.ahead(ahead) : null,
    behind > 0 ? text.repo.signals.behind(behind) : null,
  ].filter((part) => part !== null);

  useEffect(() => {
    if (!open) {
      return;
    }
    let live = true;
    setFailure(null);
    session.branches().then(
      (found) => {
        if (live) {
          setBranches(found);
        }
      },
      (error: unknown) => {
        if (live) {
          setFailure({ error });
          setBranches([]);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [open, session]);

  const act = (run: () => Promise<void>): void => {
    if (pending) {
      return;
    }
    setPending(true);
    setFailure(null);
    run().then(
      () => {
        setPending(false);
        setOpen(false);
      },
      (error: unknown) => {
        setPending(false);
        setFailure({ error });
      },
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={[text.repo.branch, label, ...drift].join(" ")}
        data-slot="branch-chip"
        className="group/branch flex min-w-0 flex-1 items-start gap-2 rounded-md py-1 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
      >
        <GitBranch
          className="mt-0.5 size-4 shrink-0 stroke-[1.7] text-muted-foreground transition-colors duration-100 group-hover/branch:text-foreground group-data-popup-open/branch:text-foreground"
          aria-hidden
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-ui-body leading-snug font-semibold text-foreground [overflow-wrap:anywhere]">
            {label}
            <ChevronDown
              className="ml-1 inline size-3 stroke-[2] text-muted-foreground/70 transition-colors duration-100 group-hover/branch:text-foreground"
              aria-hidden
            />
          </span>
          {drift.length === 0 ? null : (
            <span className="text-ui-caption text-muted-foreground [overflow-wrap:anywhere]">
              {drift.join(" · ")}
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent
        render={<MenuSurface />}
        side="bottom"
        align="start"
        sideOffset={6}
        aria-label={text.repo.branch}
        className="w-64 gap-0 text-foreground"
      >
        <BranchMenu
          branches={branches}
          current={current}
          switching
          placeholder={text.repo.branchSearch}
          locked={busy ? text.repo.branchBusy : pending ? text.composer.loading : null}
          failure={failure === null ? null : explain(text, language, failure.error)}
          onPick={(name) => {
            if (name === current) {
              setOpen(false);
              return;
            }
            act(() => session.checkoutBranch(name));
          }}
          onCreate={(name) => {
            act(() => session.createBranch(name));
          }}
          footer={
            behind === 0 ? undefined : (
              <button
                type="button"
                disabled={busy || pending}
                className={cn(menuItem, "text-foreground")}
                onClick={() => {
                  act(() => session.pullBranch());
                }}
              >
                <ArrowDownToLine aria-hidden className="size-3 shrink-0 stroke-[1.9]" />
                <span className="min-w-0 truncate">{text.repo.pullBehind(behind)}</span>
              </button>
            )
          }
        />
      </PopoverContent>
    </Popover>
  );
}
