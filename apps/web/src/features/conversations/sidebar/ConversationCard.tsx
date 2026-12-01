import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";
import { sheet } from "../../../design-system/controls";
import { type Entry, type Language, type MarkKind, signalOf } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { MarkIcon } from "./sidebar-marks";
import { signalText, stateIcons } from "./state";
import { Tip } from "./Tip";
import { modelOf, phrases, tellState, titleOf } from "../../../shared/i18n/conversations";

type Home = "status" | "problem" | "directory" | "policy";

const homes: Readonly<Record<MarkKind, Home>> = {
  archived: "status",
  imported: "status",
  frozen: "status",
  damaged: "problem",
  missing: "problem",
  cleaned: "directory",
  unconfirmed: "directory",
  policy_unavailable: "problem",
  full_access: "policy",
  gate: "policy",
  unguarded: "policy",
  queued: "status",
  jobs: "status",
  agents: "status",
  timers: "status",
};

const counted: ReadonlySet<MarkKind> = new Set(["queued", "jobs", "agents", "timers"]);

function Fact({
  label,
  value,
  details = [],
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly details?: readonly string[];
}) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground/88 [overflow-wrap:anywhere]">
        {value}
        {details.map((detail) => (
          <span key={detail} className="block text-muted-foreground first-letter:uppercase">
            {detail}
          </span>
        ))}
      </dd>
    </div>
  );
}

export function ConversationCard({
  entry,
  language,
  titled,
}: {
  readonly entry: Entry;
  readonly language: Language;
  readonly titled: boolean;
}) {
  const text = useText();
  const { conversation, state, place, marks } = entry;
  const said = (home: Home) => marks.filter((mark) => homes[mark.kind] === home);
  const sentence = (kind: MarkKind, count = 0): string => text.list.mark(kind, count);

  const tone = signalOf(state, []);
  const status = said("status");
  const promoted = state === null ? (status[0] ?? null) : null;
  const chips = promoted === null ? status : status.slice(1);
  const StateIcon = state === null ? null : stateIcons[state];
  const lead =
    StateIcon !== null
      ? {
          icon: (
            <StateIcon
              className={cn(
                "size-3.5 shrink-0 stroke-[1.75]",
                tone === null ? null : signalText[tone],
              )}
              aria-hidden
            />
          ),
          text: phrases(language, tellState(text, conversation, state)),
          ink:
            tone === null ? "text-foreground/80" : tone === "busy" ? "ink-busy" : signalText[tone],
        }
      : promoted !== null
        ? {
            icon: <MarkIcon kind={promoted.kind} className="size-3.5 text-foreground/50" />,
            text: sentence(promoted.kind, promoted.count),
            ink: "text-foreground/80",
          }
        : null;

  const executor =
    conversation.executor === undefined ? null : text.list.executors[conversation.executor];
  const model = modelOf(conversation);
  const preset =
    conversation.policy === undefined ? null : text.list.presets[conversation.policy.preset];
  const guard =
    conversation.assurance === undefined ? null : text.list.guards[conversation.assurance];
  const problems = said("problem");

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col bg-(--section) px-[3px] pb-[3px]",
        lead === null && "pt-[3px]",
      )}
      data-testid="conversation-card"
    >
      {lead === null ? null : (
        <div className="flex h-(--row) min-w-0 items-center gap-2 px-2.5">
          {lead.icon}
          <Tip label={lead.text} side="top">
            <p
              className={cn(
                "min-w-0 flex-1 truncate text-ui-body font-medium first-letter:uppercase",
                lead.ink,
              )}
            >
              {lead.text}
            </p>
          </Tip>
          {chips.length === 0 ? null : (
            <ul className="flex shrink-0 items-center gap-1">
              {chips.map((mark) => {
                const told = sentence(mark.kind, mark.count);
                return (
                  <Tip key={mark.kind} label={told} side="top">
                    <li className="flex h-5 items-center gap-1 rounded-md bg-(--control) px-1.5 text-ui-micro text-muted-foreground tabular-nums">
                      <MarkIcon kind={mark.kind} />
                      {counted.has(mark.kind) ? <span aria-hidden>{mark.count}</span> : null}
                      <span className="sr-only">{told}</span>
                    </li>
                  </Tip>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <div className={sheet}>
        {titled ? (
          <p className="px-2.5 pt-2.5 text-ui-body font-medium text-foreground [overflow-wrap:anywhere]">
            {titleOf(text, conversation)}
          </p>
        ) : null}
        {problems.length === 0 ? null : (
          <ul
            className={cn(
              "flex min-w-0 flex-col gap-1.5 bg-destructive/8 px-2.5 py-2 text-ui-caption text-destructive",
              titled && "mt-2.5",
            )}
          >
            {problems.map((mark) => (
              <li key={mark.kind} className="flex min-w-0 gap-2">
                <span className="flex h-(--type-ui-caption-line-height) items-center">
                  <MarkIcon kind={mark.kind} />
                </span>
                <span className="min-w-0 flex-1 first-letter:uppercase">{sentence(mark.kind)}</span>
              </li>
            ))}
          </ul>
        )}
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 px-2.5 py-2.5 text-ui-caption">
          {place === null ? null : (
            <Fact
              label={text.list.card.directory}
              value={<span className="font-mono font-normal">{place.root}</span>}
              details={[
                ...(place.dirty > 0 ? [text.list.changes(place.dirty)] : []),
                ...(place.shared ? [text.list.shared] : []),
                ...said("directory").map((mark) => sentence(mark.kind)),
              ]}
            />
          )}
          {executor === null && model === null ? null : (
            <Fact
              label={text.list.card.executor}
              value={
                <>
                  {executor ?? <span className="font-mono font-normal">{model}</span>}
                  {executor === null || model === null ? null : (
                    <span className="block font-mono font-normal text-muted-foreground">
                      {model}
                    </span>
                  )}
                </>
              }
            />
          )}
          {preset === null && guard === null ? null : (
            <Fact
              label={text.list.card.policy}
              value={preset ?? guard}
              details={preset === null || guard === null ? [] : [guard]}
            />
          )}
          <Fact
            label={text.list.card.created}
            value={
              <time dateTime={new Date(conversation.created_ts_ms).toISOString()}>
                {text.time.at(conversation.created_ts_ms)}
              </time>
            }
          />
        </dl>
      </div>
    </div>
  );
}
