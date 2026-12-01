import { FolderPlus } from "lucide-react";
import { useState } from "react";
import { maxLabel, maxRootBytes } from "@kraka/interface-core";
import { ControlRow, TextField } from "../../design-system/controls";
import { DialogButton, SettingsDialog } from "../../design-system/dialogs";
import { useText } from "../i18n/text";

export function AddProjectDialog({
  open,
  explain,
  onClose,
  onAdd,
}: {
  readonly open: boolean;
  readonly explain: (error: unknown) => string;
  readonly onClose: () => void;
  readonly onAdd: (root: string, label: string | null) => Promise<void>;
}) {
  const text = useText();
  const t = text.list.adding;
  const [root, setRoot] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const path = root.trim();
  const ready = path !== "" && new TextEncoder().encode(path).length <= maxRootBytes && !busy;
  const close = (): void => {
    setRoot("");
    setLabel("");
    setFailure(null);
    onClose();
  };
  const add = (): void => {
    if (!ready) {
      return;
    }
    setBusy(true);
    onAdd(path, label.trim() === "" ? null : label.trim()).then(
      () => {
        setBusy(false);
        close();
      },
      (error: unknown) => {
        setBusy(false);
        setFailure({ error });
      },
    );
  };
  const submit = (key: string, composing: boolean): boolean => {
    if (key !== "Enter" || composing) {
      return false;
    }
    add();
    return true;
  };
  return (
    <SettingsDialog
      open={open}
      icon={FolderPlus}
      title={t.title}
      description={t.description}
      onOpenChange={(next) => {
        if (!next && !busy) {
          close();
        }
      }}
      actions={
        <>
          <DialogButton disabled={busy} onClick={close}>
            {text.list.cancel}
          </DialogButton>
          <DialogButton primary disabled={!ready} onClick={add}>
            {t.confirm}
          </DialogButton>
        </>
      }
    >
      <ControlRow
        title={t.root}
        description={t.rootHint}
        control={
          <TextField
            value={root}
            aria-label={t.root}
            autoComplete="off"
            spellCheck={false}
            className="w-[min(17rem,48vw)] font-mono"
            onChange={(event) => {
              setRoot(event.target.value);
            }}
            onKeyDown={(event) => {
              if (submit(event.key, event.nativeEvent.isComposing)) {
                event.preventDefault();
              }
            }}
          />
        }
      />
      <ControlRow
        title={t.label}
        description={t.labelHint}
        control={
          <TextField
            value={label}
            maxLength={maxLabel}
            aria-label={t.label}
            autoComplete="off"
            className="w-[min(17rem,48vw)]"
            onChange={(event) => {
              setLabel(event.target.value);
            }}
            onKeyDown={(event) => {
              if (submit(event.key, event.nativeEvent.isComposing)) {
                event.preventDefault();
              }
            }}
          />
        }
      />
      {failure === null ? null : (
        <p role="alert" className="px-2.5 pt-1 pb-1.5 text-ui-caption text-destructive">
          {text.list.failed(explain(failure.error))}
        </p>
      )}
    </SettingsDialog>
  );
}
