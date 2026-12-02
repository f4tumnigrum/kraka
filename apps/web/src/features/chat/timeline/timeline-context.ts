import { createContext, useContext } from "react";
import type { Language } from "@kraka/interface-core";
import type { Platform, ThreadSession } from "../../../platform/contract";
import type { Scroller } from "./scroller";
import type { Held } from "./thread-session";

export interface TimelineScope {
  readonly id: string;
  readonly platform: Pick<Platform, "openLink" | "copyText">;
  readonly held: Held;
  readonly session: ThreadSession;
  readonly scroller: Scroller;
  readonly language: Language;
  readonly busy: boolean;
  readonly openThread: (id: string) => void;
  readonly redraft: (text: string) => void;
}

export const TimelineContext = createContext<TimelineScope | null>(null);

export function useTimelineScope(): TimelineScope {
  const scope = useContext(TimelineContext);
  if (scope === null) {
    throw new Error("a timeline part was drawn outside a timeline");
  }
  return scope;
}
