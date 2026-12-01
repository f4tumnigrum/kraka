import type { Conversation, Environment } from "./environment";
import { marksOf, placeOf, rowState, signalOf, type RowState, type Signal } from "./listing";

export interface Alert {
  readonly conversation: Conversation;
  readonly state: RowState | null;
  readonly signal: Signal;
}

function signalIn(conversation: Conversation, environment: Environment): Signal | null {
  const workspace = environment.workspaces.find(
    (candidate) => candidate.workspace_id === conversation.workspace_id,
  );
  const place = workspace === undefined ? null : placeOf(workspace);
  return signalOf(rowState(conversation), marksOf(conversation, place));
}

function calls(signal: Signal | null): signal is "asks" | "error" {
  return signal === "asks" || signal === "error";
}

export function alertsBetween(before: Environment, after: Environment): readonly Alert[] {
  const earlier = new Map(
    before.conversations.map((conversation) => [conversation.conv_id, conversation]),
  );
  return after.conversations.flatMap((conversation): Alert[] => {
    const previous = earlier.get(conversation.conv_id);
    if (previous === undefined || conversation.archived) {
      return [];
    }
    const signal = signalIn(conversation, after);
    const state = rowState(conversation);
    if (!calls(signal) || (calls(signalIn(previous, before)) && rowState(previous) === state)) {
      return [];
    }
    return [{ conversation, state, signal }];
  });
}

export function working(environment: Environment): boolean {
  return environment.conversations.some(
    (conversation) => !conversation.archived && signalIn(conversation, environment) === "busy",
  );
}
