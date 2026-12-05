import { AlarmClock, Trash2 } from "lucide-react";
import { useState } from "react";
import { Input } from "../../components/ui/input";
import { ConfirmDialog, DialogButton, SettingsDialog } from "../../design-system/dialogs";
import type { ListThread } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";

export function RemoveThreadDialog({
  thread,
  onClose,
  onConfirm,
}: {
  readonly thread: ListThread | null;
  readonly onClose: () => void;
  readonly onConfirm: (thread: ListThread) => void;
}) {
  const text = useText();
  const t = text.list.removing;
  return (
    <ConfirmDialog
      open={thread !== null}
      icon={Trash2}
      title={t.title}
      description={t.body}
      cancel={text.list.cancel}
      confirm={t.confirm}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      onConfirm={() => {
        if (thread !== null) {
          onConfirm(thread);
        }
        onClose();
      }}
    />
  );
}

function localInput(time: number): string {
  const date = new Date(time - new Date(time).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

function SnoozeForm({
  now,
  onClose,
  onConfirm,
}: {
  readonly now: number;
  readonly onClose: () => void;
  readonly onConfirm: (until: number) => void;
}) {
  const text = useText();
  const [value, setValue] = useState(() => localInput(now + 3_600_000));
  const until = new Date(value).getTime();
  const valid = Number.isFinite(until) && until > Date.now();
  return (
    <SettingsDialog
      open
      icon={AlarmClock}
      title={text.threads.snoozeTitle}
      description={text.threads.snoozeBody}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      actions={
        <>
          <DialogButton onClick={onClose}>{text.list.cancel}</DialogButton>
          <DialogButton
            primary
            disabled={!valid}
            onClick={() => {
              onConfirm(until);
              onClose();
            }}
          >
            {text.threads.actions.snooze}
          </DialogButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5 px-2.5 pt-1">
        <Input
          type="datetime-local"
          aria-label={text.threads.snoozeTitle}
          value={value}
          min={localInput(now)}
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
        {valid ? null : (
          <p className="text-ui-caption text-destructive">{text.threads.snoozePast}</p>
        )}
      </div>
    </SettingsDialog>
  );
}

export function SnoozeDialog({
  thread,
  now,
  onClose,
  onConfirm,
}: {
  readonly thread: ListThread | null;
  readonly now: number;
  readonly onClose: () => void;
  readonly onConfirm: (thread: ListThread, until: number) => void;
}) {
  return thread === null ? null : (
    <SnoozeForm
      now={now}
      onClose={onClose}
      onConfirm={(until) => {
        onConfirm(thread, until);
      }}
    />
  );
}
