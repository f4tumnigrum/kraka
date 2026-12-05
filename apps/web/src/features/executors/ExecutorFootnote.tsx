import type { ExecutorInstance, Language } from "@kraka/interface-core";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import type { ExecutorHelp } from "./executor-help";

export function ExecutorFootnote({
  instance,
  help,
  language,
  now,
  checks,
  onForget,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly now: number;
  readonly checks: boolean;
  readonly onForget: (() => void) | null;
}) {
  const text = useText();
  const words = text.executors;
  const { readiness } = instance;
  return (
    <div
      data-slot="executor-footnote"
      className="flex min-h-7 min-w-0 items-center gap-1 px-[13px] text-ui-micro text-muted-foreground [&>button:last-child]:-mr-1.5"
    >
      <span className="min-w-0 flex-1 truncate tabular-nums">
        {readiness.checkedAt === null
          ? ""
          : `${words.lastChecked} ${timeLabel(text, language, now, readiness.checkedAt)}`}
      </span>
      {checks ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={readiness.checking}
          className={cn(askQuiet, "disabled:opacity-100")}
          onClick={() => {
            help.client.recheck([instance.id]).catch(() => undefined);
          }}
        >
          <span className={readiness.checking ? "ink-busy" : undefined}>
            {readiness.checking ? words.checking : words.checkAgain}
          </span>
        </Button>
      ) : null}
      {onForget === null ? null : (
        <Button
          variant="ghost"
          size="xs"
          className={cn(askQuiet, "hover:text-destructive")}
          onClick={onForget}
        >
          {words.forget}
        </Button>
      )}
    </div>
  );
}
