import type { Language, RepoState } from "@kraka/interface-core";
import type { Platform, ThreadSession } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { LinkPull } from "./LinkPull";
import { PullCard } from "./PullCard";

export function PullTab({
  session,
  repo,
  platform,
  language,
}: {
  readonly session: Pick<ThreadSession, "linkPull" | "unlinkPull" | "watchPull" | "checkLog">;
  readonly repo: RepoState;
  readonly platform: Pick<Platform, "openLink">;
  readonly language: Language;
}) {
  const text = useText();
  const pulls = [...repo.pulls].sort(
    (first, second) =>
      Number(second.state === "open") - Number(first.state === "open") ||
      second.number - first.number,
  );
  const problem = repo.forge.kind === "unavailable" ? text.repo.barrier(repo.forge.reason) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="pull-tab">
      <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-3 pb-3">
        {pulls.length === 0 ? (
          <p className="px-1 text-ui-label text-muted-foreground" data-slot="pull-empty">
            {problem ?? text.repo.noPulls}
          </p>
        ) : (
          pulls.map((pull) => (
            <PullCard
              key={`${pull.repository}#${String(pull.number)}`}
              pull={pull}
              session={session}
              platform={platform}
              language={language}
            />
          ))
        )}
      </div>
      {repo.forge.kind !== "ready" ? null : (
        <div className="shrink-0 p-3">
          <LinkPull language={language} onLink={session.linkPull} />
        </div>
      )}
    </div>
  );
}
