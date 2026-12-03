import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";

export function CommandLine({
  command,
  onCopy,
  quiet = false,
}: {
  readonly quiet?: boolean;
  readonly command: string;
  readonly onCopy: (text: string) => Promise<void>;
}) {
  const text = useText();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, 1_600);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  return (
    <div
      data-slot="command-line"
      className={cn(
        "flex h-7 min-w-0 items-center gap-1",
        quiet ? "-mr-1" : "rounded-[calc(var(--radius)-2px)] bg-foreground/[0.05] pr-0.5 pl-2",
      )}
    >
      <code
        className={cn(
          "flex min-w-0 flex-1 font-mono text-code",
          quiet ? "text-muted-foreground" : "text-foreground",
        )}
      >
        <MiddleText text={command} tail={18} />
      </code>
      <button
        type="button"
        aria-label={copied ? text.executors.copied : text.executors.copy}
        title={copied ? text.executors.copied : text.executors.copy}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={() => {
          onCopy(command).then(
            () => {
              setCopied(true);
            },
            () => undefined,
          );
        }}
      >
        {copied ? (
          <Check aria-hidden className="size-3 stroke-[2]" />
        ) : (
          <Copy aria-hidden className="size-3 stroke-[1.8]" />
        )}
      </button>
    </div>
  );
}
