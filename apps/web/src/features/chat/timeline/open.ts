import { useState } from "react";
import { useTimelineScope } from "./timeline-context";

export function useOpen(
  id: string,
  auto = false,
): readonly [open: boolean, toggle: () => void, latched: boolean] {
  const { held } = useTimelineScope();
  const [chosen, setChosen] = useState<boolean | null>(() => held.open.get(id) ?? null);
  const [latched, setLatched] = useState(auto);
  if (auto && !latched) {
    setLatched(true);
  }
  const open = chosen ?? (latched || auto);
  return [
    open,
    () => {
      held.open.set(id, !open);
      setChosen(!open);
    },
    latched || auto,
  ];
}
