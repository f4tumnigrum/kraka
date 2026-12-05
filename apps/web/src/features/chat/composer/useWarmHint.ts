import { useEffect, useState } from "react";
import type { WarmHint } from "../../../platform/contract";
import { type DraftState, WarmTrigger } from "./warm-trigger";

export function useWarmHint(
  warm: (hint: WarmHint) => void,
  hint: WarmHint | null,
): (state: DraftState) => void {
  const [trigger] = useState(() => new WarmTrigger(warm));
  useEffect(() => {
    trigger.offer(hint);
  });
  useEffect(
    () => () => {
      trigger.close();
    },
    [trigger],
  );
  return trigger.draft;
}
