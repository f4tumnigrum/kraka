import { Trash2 } from "lucide-react";
import { ConfirmDialog } from "../../../design-system/dialogs";
import {
  type Conversation,
  type Environment,
  type Language,
  removalNotesOf,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { sentences } from "../../../shared/i18n/conversations";

export function RemoveConversationDialog({
  conversation,
  environment,
  language,
  onClose,
  onConfirm,
}: {
  readonly conversation: Conversation | null;
  readonly environment: Environment;
  readonly language: Language;
  readonly onClose: () => void;
  readonly onConfirm: (conversation: Conversation) => void;
}) {
  const text = useText();
  const t = text.list.removing;
  const notes = conversation === null ? [] : removalNotesOf(conversation, environment);
  return (
    <ConfirmDialog
      open={conversation !== null}
      icon={Trash2}
      title={t.title}
      description={sentences(language, [
        t.body,
        ...notes.map((note) => t.note(note, conversation?.fork_dependents ?? 0)),
      ])}
      cancel={text.list.cancel}
      confirm={t.confirm}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      onConfirm={() => {
        if (conversation !== null) {
          onConfirm(conversation);
        }
        onClose();
      }}
    />
  );
}

export function RemoveProjectDialog({
  open,
  onClose,
  onConfirm,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}) {
  const text = useText();
  const t = text.list.removingProject;
  return (
    <ConfirmDialog
      open={open}
      icon={Trash2}
      title={t.title}
      description={t.body}
      cancel={text.list.cancel}
      confirm={t.confirm}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      onConfirm={() => {
        onConfirm();
        onClose();
      }}
    />
  );
}
