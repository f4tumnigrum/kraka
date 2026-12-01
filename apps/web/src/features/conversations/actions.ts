import type { EnvironmentAccess, Platform } from "../../platform/contract";
import type { Conversation, ConversationAction } from "@kraka/interface-core";

type ActionHost = Pick<Platform, "copyText"> &
  EnvironmentAccess<"setConversationMeta" | "updateProject">;
export type DirectAction = Exclude<ConversationAction, "rename" | "remove">;

export function perform(
  platform: ActionHost,
  conversation: Conversation,
  action: DirectAction,
): Promise<void> {
  const client = platform.environment;
  const id = conversation.conv_id;
  switch (action) {
    case "pin":
    case "unpin":
      return client.setConversationMeta(id, { pinned: action === "pin" });
    case "read":
      return conversation.unread_seq === undefined
        ? Promise.resolve()
        : client.setConversationMeta(id, { read_through_seq: conversation.unread_seq });
    case "archive":
    case "unarchive":
      return client.setConversationMeta(id, { archived: action === "archive" });
    case "convert":
      return client.updateProject(conversation.project_id, { scratch: false });
    case "copy_id":
      return platform.copyText(id);
  }
}
