import {
  ArrowDownToLine,
  ArrowUpFromLine,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestCreate,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  type Language,
  Refusal,
  type RepoSignal,
  type RepoState,
  type Text,
  checksVerdict,
  repoSignal,
  shownPull,
} from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { Tip } from "../conversations/sidebar/Tip";

export type RepoTab = "changes" | "pulls";

type Tone = "quiet" | "plain" | "primary" | "busy" | "alert";

interface Shown {
  readonly icon: LucideIcon;
  readonly label: string | null;
  readonly tone: Tone;
  readonly tab: RepoTab;
  readonly acts: boolean;
}

function shownOf(text: Text, signal: RepoSignal): Shown {
  switch (signal.kind) {
    case "publishing":
      return {
        icon: ArrowUpFromLine,
        label: text.repo.signals.publishing,
        tone: "busy",
        tab: "changes",
        acts: false,
      };
    case "publishFailed":
      return {
        icon: TriangleAlert,
        label: text.repo.publishFailed,
        tone: "alert",
        tab: "changes",
        acts: false,
      };
    case "checks":
      return {
        icon: GitPullRequest,
        label: text.repo.verdicts[signal.verdict],
        tone: signal.verdict === "failed" ? "alert" : "busy",
        tab: "pulls",
        acts: false,
      };
    case "act":
      return {
        icon:
          signal.action === "push"
            ? ArrowUpFromLine
            : signal.action === "pull" || signal.action === "pushPull"
              ? GitPullRequestCreate
              : GitCommitHorizontal,
        label: text.repo.shortActions[signal.action],
        tone: "primary",
        tab: "changes",
        acts: true,
      };
    case "dirty":
      return {
        icon: FileDiff,
        label: text.repo.signals.dirty(signal.files),
        tone: "plain",
        tab: "changes",
        acts: false,
      };
    case "behind":
      return {
        icon: ArrowDownToLine,
        label: text.repo.signals.behind(signal.commits),
        tone: "plain",
        tab: "changes",
        acts: false,
      };
    case "pull":
      return {
        icon:
          signal.state === "merged"
            ? GitMerge
            : signal.state === "closed"
              ? GitPullRequestClosed
              : GitPullRequest,
        label: null,
        tone: "quiet",
        tab: "pulls",
        acts: false,
      };
    case "idle":
      return { icon: GitBranch, label: null, tone: "quiet", tab: "changes", acts: false };
  }
}

const tones: Readonly<Record<Tone, string>> = {
  quiet:
    "text-sidebar-foreground/65 hover:bg-(--sidebar-hover) hover:text-sidebar-foreground aria-pressed:bg-(--sidebar-hover)",
  plain:
    "text-sidebar-foreground/90 hover:bg-(--sidebar-hover) hover:text-sidebar-foreground aria-pressed:bg-(--sidebar-hover)",
  primary: "bg-(--highlight)/12 text-(--highlight) hover:bg-(--highlight)/18",
  busy: "repo-button-busy text-sidebar-foreground/85",
  alert: "bg-destructive/10 text-destructive hover:bg-destructive/15",
};

export function RepoButton({
  repo,
  shown,
  language,
  onOpen,
  onAct,
}: {
  readonly repo: RepoState;
  readonly language: Language;
  readonly shown: RepoTab | null;
  readonly onOpen: (tab: RepoTab | null) => void;
  readonly onAct: () => void;
}) {
  const text = useText();
  const { status } = repo;
  if (status.kind === "unavailable") {
    const problem = explain(text, language, new Refusal(status.problem));
    return (
      <Tip label={problem} side="bottom">
        <button
          type="button"
          aria-label={problem}
          aria-pressed={shown !== null}
          data-slot="repo-button"
          data-signal="unavailable"
          data-tone="quiet"
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-md outline-none transition-colors duration-100 focus-visible:ring-1 focus-visible:ring-ring/60",
            tones.quiet,
          )}
          onClick={() => {
            onOpen(shown === null ? "changes" : null);
          }}
        >
          <GitBranch className="size-4 stroke-[1.75] opacity-50" aria-hidden />
        </button>
      </Tip>
    );
  }
  if (status.kind !== "ready") {
    return null;
  }
  const branch =
    status.head.kind === "branch"
      ? status.head.name
      : text.repo.detached(status.head.tip.slice(0, 7));
  const signal = repoSignal(repo);
  const view = shownOf(text, signal);
  const pull = shownPull(repo.pulls);
  const verdict = pull === null || pull.state !== "open" ? null : checksVerdict(pull.checks);
  const facts = [
    view.label,
    branch,
    status.dirty.files === 0 ? null : text.repo.files(status.dirty.files),
    pull === null
      ? null
      : `#${String(pull.number)} ${verdict === null ? text.repo.pullStates[pull.state] : text.repo.verdicts[verdict]}`,
  ].filter((part) => part !== null);
  const open = shown !== null;
  const Icon = view.icon;
  return (
    <Tip label={facts.join(" · ")} side="bottom">
      <button
        type="button"
        aria-label={facts.join(" · ")}
        aria-pressed={open}
        data-slot="repo-button"
        data-signal={signal.kind}
        data-tone={view.tone}
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-md outline-none transition-colors duration-100 focus-visible:ring-1 focus-visible:ring-ring/60",
          tones[view.tone],
          open && (view.tone === "quiet" || view.tone === "plain") && "text-sidebar-foreground",
        )}
        onClick={() => {
          if (open) {
            onOpen(null);
          } else if (view.acts) {
            onAct();
          } else {
            onOpen(view.tab);
          }
        }}
      >
        <Icon className="size-4 stroke-[1.75]" aria-hidden />
      </button>
    </Tip>
  );
}
