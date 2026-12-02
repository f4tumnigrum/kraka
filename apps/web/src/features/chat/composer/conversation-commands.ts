import {
  Archive,
  CircleCheckBig,
  Eraser,
  GitFork,
  Pencil,
  Pin,
  PinOff,
  Shrink,
  Sparkles,
  SquarePen,
} from "lucide-react";
import type { Conversation, ListChange, Text } from "@kraka/interface-core";
import type { ThreadSession } from "../../../platform/contract";
import type { SlashCommand } from "./useCompletion";

export interface CommandHost {
  readonly text: Text;
  readonly conversation: Conversation | undefined;
  readonly session: ThreadSession;
  readonly pinned: boolean;
  readonly lastRound: string | null;
  readonly change: (change: ListChange) => Promise<void>;
  readonly rename: (title: string) => Promise<void>;
  readonly chooseModel: () => void;
  readonly openThread: (id: string) => void;
  readonly startNew: (project: string) => void;
}

export function conversationCommands({
  text,
  conversation,
  session,
  pinned,
  lastRound,
  change,
  rename,
  chooseModel,
  openThread,
  startNew,
}: CommandHost): readonly SlashCommand[] {
  if (conversation === undefined) {
    return [];
  }
  return [
    {
      name: "compact",
      icon: Shrink,
      label: text.composer.compact,
      argument: text.composer.compactHint,
      run: (instructions: string) => session.compact(instructions === "" ? null : instructions),
    },
    { name: "clear", icon: Eraser, label: text.composer.clearContext, run: () => session.clear() },
    ...(conversation.executor === "kernel"
      ? [{ name: "model", icon: Sparkles, label: text.composer.switchModel, run: chooseModel }]
      : []),
    ...(lastRound === null
      ? []
      : [
          {
            name: "fork",
            icon: GitFork,
            label: text.timeline.fork,
            run: () => session.fork(lastRound).then(openThread),
          },
        ]),
    {
      name: "rename",
      icon: Pencil,
      label: text.list.conversation.rename,
      argument: text.composer.renameHint,
      run: (title: string) => (title === "" ? undefined : rename(title)),
    },
    {
      name: pinned ? "unpin" : "pin",
      icon: pinned ? PinOff : Pin,
      label: pinned ? text.list.conversation.unpin : text.list.conversation.pin,
      run: () => change(pinned ? { kind: "unpin" } : { kind: "pin", position: null }),
    },
    {
      name: "done",
      icon: CircleCheckBig,
      label: text.asks.done,
      run: () => change({ kind: "settle" }),
    },
    {
      name: "archive",
      icon: Archive,
      label: text.list.conversation.archive,
      run: () => change({ kind: "archive" }),
    },
    {
      name: "new",
      icon: SquarePen,
      label: text.list.new,
      run: () => {
        startNew(conversation.project_id);
      },
    },
  ];
}
