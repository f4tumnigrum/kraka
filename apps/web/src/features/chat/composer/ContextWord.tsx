import { type ContextUse, type Language, contextGauge } from "@kraka/interface-core";
import { useState } from "react";
import { MenuSurface } from "../../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { menuItem } from "../../repo/repo-chrome";
import { chip } from "./chrome";

function tokens(language: Language, value: number): string {
  return new Intl.NumberFormat(language === "zh" ? "zh-CN" : "en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function ContextWord({
  context,
  language,
  onCompact,
}: {
  readonly context: ContextUse | null;
  readonly language: Language;
  readonly onCompact: (() => Promise<void>) | null;
}) {
  const text = useText();
  const words = text.contextWord;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const gauge = contextGauge(context);
  if (gauge === null) return null;
  const used = tokens(language, gauge.usedTokens);
  const window = tokens(language, gauge.windowTokens);
  const tip = [
    gauge.estimated ? words.tipAbout(used, window) : words.tip(used, window),
    gauge.autoCompactAt === null ? null : words.auto(tokens(language, gauge.autoCompactAt)),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const label = gauge.estimated ? words.about(gauge.percent) : words.word(gauge.percent);
  const word = (
    <span
      data-slot="context-word"
      data-tone={gauge.tone}
      title={tip}
      className={cn(
        chip,
        "tabular-nums",
        gauge.tone === "caution" &&
          "text-(--caution) hover:text-(--caution) data-popup-open:text-(--caution)",
        busy && "ink-busy",
      )}
    >
      {label}
    </span>
  );
  if (onCompact === null) return word;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-slot="context-word"
        data-tone={gauge.tone}
        title={tip}
        className={cn(
          chip,
          "tabular-nums",
          gauge.tone === "caution" &&
            "text-(--caution) hover:text-(--caution) data-popup-open:text-(--caution)",
        )}
      >
        <span className={busy ? "ink-busy" : undefined}>{label}</span>
      </PopoverTrigger>
      <PopoverContent
        render={<MenuSurface />}
        side="top"
        align="end"
        sideOffset={6}
        className="w-max min-w-44 gap-0 text-foreground"
      >
        <button
          type="button"
          className={cn(menuItem, "gap-3")}
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setBusy(true);
            onCompact().finally(() => {
              setBusy(false);
            });
          }}
        >
          <span className="shrink-0">{words.compact}</span>
          <span className="ml-auto text-ui-micro text-muted-foreground">{words.compactDoes}</span>
        </button>
        <p className="px-2 pt-0.5 pb-1 text-ui-micro text-muted-foreground tabular-nums">{tip}</p>
      </PopoverContent>
    </Popover>
  );
}
