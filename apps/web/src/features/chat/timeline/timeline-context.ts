import { createContext, useContext } from "react";
import type { AgentPick, Catalog, Language } from "@kraka/interface-core";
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
  readonly catalog: Catalog;
  readonly busy: boolean;
  readonly openThread: (id: string) => void;
  readonly openAgent: (pick: AgentPick | null) => void;
  readonly pickedAgent: AgentPick | null;
  readonly bringBack: ((text: string) => void) | null;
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
