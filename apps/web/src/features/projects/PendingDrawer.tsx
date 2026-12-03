import { type Creation, type Language, creationView, shortPath } from "@kraka/interface-core";
import { FolderDown } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import type { ProjectsClient } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { AskNote, AskStrip, AskTitle, askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { ComposerDrawer } from "../chat/composer/ComposerDrawer";
import { InkLine } from "../usage/InkLine";
import { creationName } from "./creation-label";

export function PendingDrawer({
  creation,
  projects,
  language,
  onRetried,
  onDismissed,
}: {
  readonly creation: Creation;
  readonly projects: Pick<ProjectsClient, "cancel" | "retry" | "dismiss">;
  readonly language: Language;
  readonly onRetried: (creationId: string) => void;
  readonly onDismissed: () => void;
}) {
  const text = useText();
  const t = text.projects.creation;
  const view = creationView(creation);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = (work: Promise<unknown>): void => {
    setBusy(true);
    setFailure(null);
    work.then(
      () => {
        setBusy(false);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(explain(text, language, error));
      },
    );
  };
  const name = creationName(text, creation);
  const lead =
    view.tone === "failed" ? (
      <>
        <AskTitle>{t.failed(name)}</AskTitle>
        <AskNote>{view.reason === null ? "" : t.reasons[view.reason]}</AskNote>
      </>
    ) : view.tone === "cancelled" ? (
      <AskTitle>{t.cancelled(name)}</AskTitle>
    ) : (
      <>
        <span className="min-w-0 shrink-0 truncate text-ui-label ink-busy">
          {view.stage === null ? "" : t.stages[view.stage]}
        </span>
        <AskNote>{view.phase ?? ""}</AskNote>
      </>
    );
  const actions =
    view.tone === "running" ? (
      <Button
        size="xs"
        variant="ghost"
        className={askQuiet}
        disabled={busy || !view.cancel}
        onClick={() => {
          attempt(projects.cancel(creation.id));
        }}
      >
        {t.cancel}
      </Button>
    ) : (
      <>
        <Button
          size="xs"
          variant="ghost"
          className={askQuiet}
          disabled={busy}
          onClick={() => {
            projects.dismiss(creation.id);
            onDismissed();
          }}
        >
          {t.dismiss}
        </Button>
        {view.retry ? (
          <Button
            size="xs"
            className={askPrimary}
            disabled={busy}
            onClick={() => {
              attempt(projects.retry(creation.id).then(onRetried));
            }}
          >
            {t.retry}
          </Button>
        ) : null}
      </>
    );
  return (
    <ComposerDrawer kind="creation" label={t.label}>
      <AskStrip
        frame={{
          label: t.label,
          pageKey: creation.id,
          open: true,
          onOpen: () => undefined,
          pager: null,
          failure,
        }}
        icon={FolderDown}
        lead={lead}
        actions={actions}
      />
      {view.tone === "running" && view.percent !== null ? (
        <div className="px-3">
          <InkLine share={view.percent / 100} className="h-4">
            <span className="text-ui-micro font-medium text-foreground tabular-nums">
              {t.percent(view.percent)}
            </span>
          </InkLine>
        </div>
      ) : null}
      {creation.destination === "" ? null : (
        <p
          title={creation.destination}
          className="truncate px-3 pb-1.5 font-mono text-ui-micro text-muted-foreground"
        >
          {shortPath(creation.destination, 64)}
        </p>
      )}
    </ComposerDrawer>
  );
}
