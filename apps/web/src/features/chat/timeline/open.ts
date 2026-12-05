import { useState } from "react";
import { useTimelineScope } from "./timeline-context";

export function useOpen(
  id: string,
  auto = false,
): readonly [open: boolean, toggle: () => void, set: (open: boolean) => void] {
  const { held } = useTimelineScope();
  const [chosen, setChosen] = useState<boolean | null>(() => held.open.get(id) ?? null);
  const open = chosen ?? auto;
  const set = (next: boolean): void => {
    held.open.set(id, next);
    setChosen(next);
  };
  return [
    open,
    () => {
      set(!open);
    },
    set,
  ];
}
