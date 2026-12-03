import type { ReactNode } from "react";
import type { ExecutorInstance, Language, ListThread, ThreadState } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { phrases } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";

const urgent: ReadonlySet<ThreadState> = new Set(["approval", "answer", "plan"]);
const broken: ReadonlySet<ThreadState> = new Set(["failure"]);

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-popover-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function ThreadCard({
  thread,
  state,
  project,
  executors,
  language,
}: {
  readonly thread: ListThread;
  readonly state: ThreadState | null;
  readonly project: string | null;
  readonly executors: readonly ExecutorInstance[];
  readonly language: Language;
}) {
  const text = useText();
  const told = [
    ...(state === null || state === "ready" ? [] : [text.threads.states[state]]),
    ...(thread.openTodos > 0 ? [text.threads.todos(thread.openTodos)] : []),
  ];
  const branch = thread.branch ?? null;
  const bound = thread.executor ?? null;
  const instance = executors.find((known) => known.id === bound?.instanceId);
  const model =
    bound === null || bound.model === null
      ? null
      : (instance?.models.find((known) => known.id === bound.model)?.name ?? bound.model);
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-testid="thread-card">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-ui-body font-semibold text-popover-foreground [overflow-wrap:anywhere]">
          {thread.title === "" ? text.list.untitled : thread.title}
        </p>
        {told.length === 0 ? null : (
          <p
            className={cn(
              "text-ui-caption font-medium first-letter:uppercase",
              state !== null && urgent.has(state)
                ? "text-highlight"
                : state !== null && broken.has(state)
                  ? "text-destructive"
                  : "text-popover-foreground/80",
            )}
          >
            {phrases(language, told)}
          </p>
        )}
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-ui-caption">
        <Fact label={text.threads.card.project}>{project ?? text.list.noProject}</Fact>
        {branch === null ? null : (
          <Fact label={text.threads.card.branch}>
            <span className="font-mono font-normal">{branch}</span>
          </Fact>
        )}
        {instance === undefined ? null : (
          <Fact label={text.threads.card.executor}>
            {instance.name}
            {model === null ? null : <span className="block text-muted-foreground">{model}</span>}
          </Fact>
        )}
        <Fact label={text.threads.card.created}>
          <time dateTime={new Date(thread.createdAt).toISOString()}>
            {text.time.at(thread.createdAt)}
          </time>
        </Fact>
      </dl>
    </div>
  );
}
