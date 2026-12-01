import {
  Activity,
  Bot,
  CircleCheck,
  CirclePause,
  CircleStop,
  CircleX,
  Hand,
  MessageCircleQuestionMark,
  OctagonPause,
  Unplug,
  type LucideIcon,
} from "lucide-react";
import type { RowState, Signal, Standing } from "@kraka/interface-core";

export const restingInk = "text-sidebar-foreground/62";

export const signalInk: Readonly<Record<Signal, string>> = {
  error: "font-medium text-destructive",
  asks: "font-semibold text-sidebar-foreground",
  busy: "sidebar-busy-title font-medium",
};

export const signalText: Readonly<Record<Signal, string>> = {
  error: "text-destructive",
  asks: "text-foreground",
  busy: "text-muted-foreground",
};

export const stateIcons: Readonly<Record<RowState, LucideIcon>> = {
  approval: Hand,
  question: MessageCircleQuestionMark,
  stopping: CircleStop,
  running: Activity,
  waiting_agents: Bot,
  unbound: Unplug,
  interrupted: CirclePause,
  failed: CircleX,
  held: OctagonPause,
  done: CircleCheck,
};

export const standingDot: Readonly<Record<Standing, string>> = {
  offline: "ring-1 ring-muted-foreground ring-inset",
  connecting: "animate-pulse bg-muted-foreground",
  reconnecting: "animate-pulse bg-muted-foreground",
  serving: "bg-sidebar-foreground/45",
  draining: "bg-muted-foreground",
  safe_mode: "bg-destructive",
  stopping: "bg-muted-foreground",
};
