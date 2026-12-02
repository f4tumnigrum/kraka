import { ChevronRight } from "lucide-react";
import { memo } from "react";
import type { Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { Divider } from "./Divider";
import { useOpen } from "./open";
import { TurnView } from "./TurnView";

export const UndoneFold = memo(function UndoneFold({
  id,
  turns,
}: {
  readonly id: string;
  readonly turns: readonly Turn[];
}) {
  const text = useText();
  const [open, toggle] = useOpen(id);
  return (
    <div data-slot="undone" className="py-2.5">
      <Divider onClick={toggle} expanded={open}>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 stroke-[1.8] transition-transform duration-150",
            open && "rotate-90",
          )}
        />
        {text.timeline.undone(turns.length)}
      </Divider>
      {open ? (
        <div data-slot="undone-turns" className="mt-1 opacity-60">
          {turns.map((turn) => (
            <TurnView key={turn.key} turn={turn} />
          ))}
        </div>
      ) : null}
    </div>
  );
});
