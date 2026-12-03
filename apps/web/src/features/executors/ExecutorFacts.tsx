import type { ExecutorInstance, Language } from "@kraka/interface-core";
import { Button } from "../../components/ui/button";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { note } from "../usage/usage-chrome";
import { rosterDrop, rosterGrid, rosterIndent } from "./executor-chrome";

const shownModels = 8;
const term = cn("min-w-0 truncate text-muted-foreground", rosterIndent);

export function ExecutorFacts({
  id,
  instance,
  language,
  now,
  onForget,
}: {
  readonly id: string;
  readonly instance: ExecutorInstance;
  readonly language: Language;
  readonly now: number;
  readonly onForget: (() => void) | null;
}) {
  const text = useText();
  const words = text.executors;
  const { detail, readiness, models } = instance;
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
    <div id={id} data-slot="executor-facts" className="flex min-w-0 flex-col text-ui-caption">
      {named.length === 0 ? null : (
        <div className={cn(rosterGrid, "min-h-7 items-baseline py-1")}>
          <span className={term}>{words.models}</span>
          <span
            className={cn(
              "col-span-2 flex min-w-0 flex-wrap gap-x-3.5 gap-y-0.5 text-foreground/75",
              rosterDrop,
            )}
          >
            {named.slice(0, shownModels).map((model) => (
              <span key={model.id} className="min-w-0 truncate">
                {model.name}
              </span>
            ))}
            {hidden > 0 ? (
              <span className="text-muted-foreground tabular-nums">+{hidden}</span>
            ) : null}
          </span>
          <span />
        </div>
      )}
      <div className={cn(rosterGrid, "min-h-7")}>
        <span className={term}>{detail.program === null ? origin : words.program}</span>
        <span className={cn("flex min-w-0 items-baseline gap-3", rosterDrop)}>
          {detail.program === null ? null : (
            <>
              <MiddleText
                text={detail.program}
                tail={16}
                className="font-mono text-code text-foreground/75"
              />
              <span className={cn(note, "shrink-0")}>{origin}</span>
            </>
          )}
        </span>
        <span className="flex min-w-0 justify-end">
          {onForget === null ? null : (
            <Button
              variant="ghost"
              size="xs"
              className={cn(askQuiet, "-mr-1.5")}
              onClick={onForget}
            >
              {words.forget}
            </Button>
          )}
        </span>
        <span />
      </div>
    </div>
  );
}
