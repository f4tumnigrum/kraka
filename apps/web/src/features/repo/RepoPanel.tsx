import { X } from "lucide-react";
import { Refusal, type RepoState } from "@kraka/interface-core";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { PanelShell } from "../chat/panel/PanelShell";
import { useTimelineScope } from "../chat/timeline/timeline-context";
import { BranchChip } from "./BranchChip";
import { ChangesTab } from "./ChangesTab";
import { PullTab } from "./PullTab";
import type { RepoTab } from "./RepoButton";
import { Segmented } from "./Segmented";

export function RepoPanel({
  tab,
  repo,
  lastRound,
  focus,
  width,
  onWidth,
  onTab,
  onClose,
}: {
  readonly tab: RepoTab;
  readonly repo: RepoState;
  readonly lastRound: string | null;
  readonly focus: number;
  readonly width: number;
  readonly onWidth: (width: number) => void;
  readonly onTab: (tab: RepoTab) => void;
  readonly onClose: () => void;
}) {
  const text = useText();
  const { session, platform, language, busy } = useTimelineScope();
  return (
    <PanelShell
      label={text.repo.panel}
      slot="repo-panel"
      width={width}
      onWidth={onWidth}
      onClose={onClose}
    >
      <header className="flex shrink-0 flex-col gap-3 px-4 pt-3 pb-3">
        <div className="flex min-w-0 items-start gap-2">
          {repo.status.kind !== "ready" ? null : (
            <BranchChip session={session} status={repo.status} busy={busy} language={language} />
          )}
          <button
            type="button"
            aria-label={text.repo.closePanel}
            className="-mt-0.5 -mr-1.5 ml-auto grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
            onClick={onClose}
          >
            <X className="size-4 stroke-[1.7]" aria-hidden />
          </button>
        </div>
        {repo.status.kind === "unavailable" ? null : (
          <Segmented
            label={text.repo.panel}
            value={tab}
            segments={[
              { value: "changes", label: text.repo.tabs.changes },
              { value: "pulls", label: text.repo.tabs.pulls, count: repo.pulls.length },
            ]}
            onChange={onTab}
          />
        )}
      </header>
      {repo.status.kind === "unavailable" ? (
        <p
          role="status"
          className="px-4 py-3 text-ui-label text-foreground/80"
          data-slot="repo-problem"
        >
          {explain(text, language, new Refusal(repo.status.problem))}
        </p>
      ) : tab === "changes" ? (
        <ChangesTab
          session={session}
          repo={repo}
          lastRound={lastRound}
          focus={focus}
          language={language}
        />
      ) : (
        <PullTab session={session} repo={repo} platform={platform} language={language} />
      )}
    </PanelShell>
  );
}
