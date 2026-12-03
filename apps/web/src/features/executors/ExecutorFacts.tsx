import type { ExecutorInstance, Language, QuotaAccount } from "@kraka/interface-core";
import { Button } from "../../components/ui/button";
import { MiddleText } from "../../design-system/MiddleText";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { QuotaMeter } from "../usage/QuotaMeter";

const shownModels = 8;
const term = "text-muted-foreground";

export function ExecutorFacts({
  instance,
  quota,
  language,
  now,
  onForget,
}: {
  readonly instance: ExecutorInstance;
  readonly quota: QuotaAccount | null;
  readonly language: Language;
  readonly now: number;
  readonly onForget: (() => void) | null;
}) {
  const text = useText();
  const words = text.executors;
  const { detail, readiness, models } = instance;
  const lines = quota?.lines ?? [];
  const named = [...models].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const hidden = named.length - shownModels;
  const origin = [
    detail.source === "added" ? words.added : words.found,
    readiness.checkedAt === null
      ? null
      : words.checked(timeLabel(text, language, now, readiness.checkedAt)),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <div data-slot="executor-facts" className="flex min-w-0 flex-col gap-1.5">
      <dl className="m-0 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-ui-caption">
        {lines.length === 0 ? null : (
          <>
            <dt className={term}>{words.limits}</dt>
            <dd className="m-0 -mt-0.5 grid min-w-0 grid-cols-2 gap-x-6 gap-y-1.5 @max-[30rem]/facts:grid-cols-1">
              {lines.map((line) => (
                <QuotaMeter key={line.id} line={line} language={language} now={now} />
              ))}
            </dd>
          </>
        )}
        {named.length === 0 ? null : (
          <>
            <dt className={term}>{words.models}</dt>
            <dd className="m-0 flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-foreground/88">
              {named.slice(0, shownModels).map((model) => (
                <span key={model.id} className="min-w-0 truncate">
                  {model.name}
                </span>
              ))}
              {hidden > 0 ? (
                <span className="text-muted-foreground tabular-nums">+{hidden}</span>
              ) : null}
            </dd>
          </>
        )}
        {detail.program === null ? null : (
          <>
            <dt className={term}>{words.program}</dt>
            <dd className="m-0 flex min-w-0 font-mono text-code text-foreground/88">
              <MiddleText text={detail.program} tail={16} />
            </dd>
          </>
        )}
      </dl>
      <div className="flex min-h-6 min-w-0 items-center gap-3">
        <span className="min-w-0 flex-1 truncate text-ui-micro text-muted-foreground">
          {origin}
        </span>
        {onForget === null ? null : (
          <Button variant="ghost" size="xs" className={`${askQuiet} -mr-1.5`} onClick={onForget}>
            {words.forget}
          </Button>
        )}
      </div>
    </div>
  );
}
