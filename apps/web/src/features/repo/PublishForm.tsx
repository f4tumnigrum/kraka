import { useEffect, useRef, useState } from "react";
import {
  type Language,
  type PublishChoice,
  type RepoState,
  commitBarrier,
  draftProblem,
  headName,
  publishAction,
  publishDefaults,
  remoteBarrier,
} from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import type { ThreadSession } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { primaryButton, raised, well } from "./repo-chrome";
import { PublishSteps } from "./PublishSteps";

const toggle =
  "inline-flex h-6 shrink-0 items-center rounded-md px-2.5 text-ui-caption font-medium outline-none transition-colors duration-100 focus-visible:ring-1 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-45";

const input =
  "w-full min-w-0 bg-transparent px-2 py-1.5 text-ui-label text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60";

export function PublishForm({
  session,
  repo,
  paths,
  focus,
  language,
}: {
  readonly session: Pick<ThreadSession, "publish">;
  readonly repo: RepoState;
  readonly paths: readonly string[];
  readonly focus: number;
  readonly language: Language;
}) {
  const text = useText();
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const [wanted, setWanted] = useState<Partial<Pick<PublishChoice, "push" | "pull">>>({});
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus > 0) {
      first.current?.focus();
    }
  }, [focus]);
  const local = commitBarrier(repo);
  const remote = remoteBarrier(repo);
  const defaults = publishDefaults(repo);
  const dirty = repo.status.kind === "ready" && repo.status.dirty.files > 0;
  const push = remote === null && (wanted.push ?? defaults.push);
  const canPull = remote === null && headName(repo.status) !== repo.base;
  const pull = canPull && push && (wanted.pull ?? defaults.pull);
  const choice: PublishChoice = { commit: local === null && dirty && paths.length > 0, push, pull };
  const action = publishAction(choice);
  const [subject = "", ...rest] = message.split("\n");
  const pullTitle = choice.commit ? subject : (title ?? subject);
  const draft = {
    paths: choice.commit ? paths : [],
    message: message.trim(),
    push,
    pull: pull ? { title: pullTitle.trim(), body: rest.join("\n").trim() } : null,
  };
  const problem = draftProblem({ ...choice, commit: local === null && dirty }, draft);
  const progress =
    repo.publishing !== null && repo.publishing.id !== dismissed ? repo.publishing : null;

  if (progress !== null) {
    return (
      <PublishSteps
        progress={progress}
        onDismiss={() => {
          setDismissed(progress.id);
        }}
      />
    );
  }
  if (local !== null) {
    const why = text.repo.barrier(local);
    return why === null || !dirty ? null : (
      <p
        className={cn(well, "px-3 py-2.5 text-ui-caption text-muted-foreground")}
        data-slot="publish-barrier"
      >
        {why}
      </p>
    );
  }
  if (!dirty && action === null && remote === null) {
    return null;
  }

  const submit = (): void => {
    if (sending || action === null || problem !== null) {
      return;
    }
    setSending(true);
    setFailure(null);
    session.publish(draft).then(
      () => {
        setSending(false);
        setMessage("");
        setTitle(null);
        setWanted({});
        setDismissed(null);
      },
      (error: unknown) => {
        setSending(false);
        setFailure({ error });
      },
    );
  };

  const chipOf = (on: boolean): string =>
    cn(toggle, on ? cn(raised, "text-foreground") : "text-muted-foreground hover:text-foreground");

  return (
    <form
      className={cn(
        well,
        "flex flex-col gap-1 p-1.5 transition-shadow duration-150 focus-within:shadow-[0_0_0_1px_color-mix(in_oklab,var(--ring)_45%,transparent)]",
      )}
      data-slot="publish-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {dirty ? (
        <textarea
          ref={first}
          rows={2}
          aria-label={text.repo.message}
          placeholder={text.repo.message}
          value={message}
          disabled={sending}
          className={cn(input, "resize-none")}
          onChange={(event) => {
            setMessage(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
      ) : null}
      {pull && !choice.commit ? (
        <input
          type="text"
          aria-label={text.repo.pullTitle}
          placeholder={text.repo.pullTitle}
          value={pullTitle}
          disabled={sending}
          className={input}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      ) : null}
      {remote === null ? null : (
        <p className="px-2 text-ui-caption text-muted-foreground" data-slot="publish-barrier">
          {text.repo.barrier(remote)}
        </p>
      )}
      {failure === null ? null : (
        <p role="alert" className="px-2 text-ui-caption text-destructive">
          {explain(text, language, failure.error)}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-1 pl-0.5">
        {remote !== null ? null : (
          <>
            <button
              type="button"
              aria-pressed={push}
              disabled={sending}
              className={chipOf(push)}
              onClick={() => {
                setWanted((current) => ({ ...current, push: !push }));
              }}
            >
              {text.repo.togglePush}
            </button>
            {canPull ? (
              <button
                type="button"
                aria-pressed={pull}
                disabled={sending || !push}
                className={chipOf(pull)}
                onClick={() => {
                  setWanted((current) => ({ ...current, pull: !pull }));
                }}
              >
                {text.repo.togglePull}
              </button>
            ) : null}
          </>
        )}
        <button
          type="submit"
          data-slot="publish-submit"
          disabled={sending || action === null || problem !== null}
          className={cn(primaryButton, "ml-auto")}
        >
          {text.repo.shortActions[action ?? "commit"]}
        </button>
      </div>
    </form>
  );
}
