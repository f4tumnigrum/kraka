import { createContext, useContext } from "react";
import type { Platform } from "../../../platform/contract";
import type { Language, TimelineStore } from "@kraka/interface-core";
import type { Held } from "./timelines";
import type { Scroller } from "./scroller";

export interface TimelineScope {
  readonly id: string;
  readonly platform: Pick<Platform, "openLink" | "copyText">;
  readonly held: Held;
  readonly store: TimelineStore;
  readonly scroller: Scroller;
  readonly language: Language;
  readonly observed: boolean;
  readonly near: (key: string) => boolean;
}

export const TimelineContext = createContext<TimelineScope | null>(null);

export function useTimelineScope(): TimelineScope {
  const scope = useContext(TimelineContext);
  if (scope === null) {
    throw new Error("a timeline part was drawn outside a timeline");
  }
  return scope;
}
