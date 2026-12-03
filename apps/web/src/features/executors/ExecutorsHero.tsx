import { type ExecutorInstance, usableExecutor } from "@kraka/interface-core";
import { familyMarks } from "../../components/marks/marks";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { note } from "../usage/usage-chrome";

export function ExecutorsHero({
  executors,
  fine,
}: {
  readonly executors: readonly ExecutorInstance[];
  readonly fine: string;
}) {
  const text = useText();
  const usable = executors.filter(usableExecutor).length;
  const cast = [...executors].sort((a, b) => Number(usableExecutor(b)) - Number(usableExecutor(a)));
  return (
    <div data-slot="executors-hero" className="flex min-w-0 flex-wrap items-end gap-x-10 gap-y-6">
      <div className="flex min-w-0 flex-[1_1_14rem] flex-col">
        <p className="flex items-baseline text-[2.5rem] leading-none font-semibold tracking-[-0.03em] text-foreground tabular-nums">
          {usable}
          <span className="text-[1.375rem] font-medium tracking-normal text-foreground/45">
            /{executors.length}
          </span>
        </p>
        <p className="mt-3 text-ui-caption text-muted-foreground">{text.executors.usable}</p>
        {fine === "" ? null : <p className={note}>{fine}</p>}
      </div>
      <div aria-hidden className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 pb-0.5">
        {cast.map((instance) => {
          const Mark = familyMarks[instance.family];
          return (
            <Mark
              key={instance.id}
              className={cn(
                "size-5 shrink-0 transition-opacity duration-300",
                !usableExecutor(instance) && "opacity-25",
              )}
            />
          );
        })}
      </div>
    </div>
  );
}
