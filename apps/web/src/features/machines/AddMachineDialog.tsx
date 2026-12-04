import {
  type AddDialog,
  type AddEvent,
  type AddSource,
  addDialogStart,
  addDialogStep,
} from "@kraka/interface-core";
import { Server } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { TextField } from "../../design-system/controls";
import { DialogButton, SettingsDialog } from "../../design-system/dialogs";
import type { MachineAddition, Machines } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { PairingCode } from "../pairing/PairingCode";

export function AddMachineDialog({
  open,
  machines,
  source,
  known,
  onAdded,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly machines: Pick<Machines, "add">;
  readonly source: AddSource;
  readonly known: readonly string[];
  readonly onAdded?: (machine: string) => void;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const text = useText();
  const t = text.machines.adding;
  const id = useId();
  const [dialog, setDialog] = useState<AddDialog>(addDialogStart);
  const held = useRef<AddDialog>(addDialogStart);
  const flow = useRef<MachineAddition | null>(null);

  const apply = (event: AddEvent): void => {
    const next = addDialogStep(held.current, event);
    held.current = next.dialog;
    setDialog(next.dialog);
    if (next.submit !== null) flow.current?.submit(next.submit);
    if (next.cancel) flow.current?.cancel();
  };

  useEffect(() => {
    if (!open) return;
    const started = machines.add();
    flow.current = started;
    held.current = addDialogStart;
    setDialog(addDialogStart);
    const stop = started.step.subscribe(() => {
      const next = addDialogStep(held.current, { kind: "step", step: started.step.get() });
      held.current = next.dialog;
      setDialog(next.dialog);
    });
    return () => {
      stop();
      started.cancel();
      if (flow.current === started) flow.current = null;
    };
  }, [open, machines]);

  useEffect(() => {
    if (dialog.stage === "added") onAdded?.(dialog.machine);
  }, [dialog, onAdded]);

  const close = (): void => {
    onOpenChange(false);
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    apply({ kind: "submit", source, known });
  };
  const busy = dialog.stage === "connecting" || dialog.stage === "confirming";

  return (
    <SettingsDialog
      open={open}
      icon={Server}
      title={t.title}
      {...(source.kind === "browser" && dialog.stage === "link"
        ? { description: t.browserNote }
        : {})}
      onOpenChange={onOpenChange}
      actions={
        dialog.stage === "added" ? (
          <DialogButton primary onClick={close}>
            {t.done}
          </DialogButton>
        ) : (
          <>
            <DialogButton
              onClick={() => {
                if (busy) apply({ kind: "back" });
                else close();
              }}
            >
              {text.machines.cancel}
            </DialogButton>
            {busy ? null : (
              <DialogButton
                primary
                type="submit"
                form={id}
                disabled={dialog.stage !== "link" || dialog.link.trim() === ""}
              >
                {t.next}
              </DialogButton>
            )}
          </>
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-2 px-2.5 pt-1 pb-2" data-slot="add-machine">
        {dialog.stage === "link" ? (
          <form id={id} className="flex min-w-0 flex-col gap-1.5" onSubmit={submit}>
            <label htmlFor={`${id}-link`} className="text-ui-label">
              {t.link}
            </label>
            <TextField
              id={`${id}-link`}
              value={dialog.link}
              placeholder={t.placeholder}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              aria-invalid={dialog.problem !== null}
              onChange={(event) => {
                apply({ kind: "type", link: event.target.value });
              }}
            />
            {dialog.problem === null ? null : (
              <p role="alert" className="text-ui-caption text-destructive [overflow-wrap:anywhere]">
                {dialog.detail === null
                  ? t.problems[dialog.problem]
                  : `${t.problems[dialog.problem]} · ${dialog.detail}`}
              </p>
            )}
          </form>
        ) : dialog.stage === "connecting" ? (
          <p role="status" className="ink-busy py-3 text-ui-body text-muted-foreground">
            {t.connecting}
          </p>
        ) : dialog.stage === "confirming" ? (
          <div className="flex min-w-0 flex-col items-start gap-2 py-1" role="status">
            <p className="text-ui-body text-foreground">{t.compare}</p>
            <PairingCode code={dialog.code} />
            <p className="ink-busy text-ui-caption text-muted-foreground">{t.waiting}</p>
            <p className="text-ui-caption text-muted-foreground [overflow-wrap:anywhere]">
              {t.approveThere(dialog.code)}
            </p>
          </div>
        ) : (
          <p role="status" className="py-3 text-ui-body text-foreground">
            {t.added(dialog.label ?? text.machines.machine)}
          </p>
        )}
      </div>
    </SettingsDialog>
  );
}
