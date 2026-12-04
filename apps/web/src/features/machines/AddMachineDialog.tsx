import {
  type AddDialog,
  type AddEvent,
  type AddSource,
  type AddWay,
  addDialogStart,
  addDialogStep,
  codesMatch,
} from "@kraka/interface-core";
import { Server } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Segmented, TextField } from "../../design-system/controls";
import { DialogButton, SettingsDialog } from "../../design-system/dialogs";
import type { MachineAddition, Machines } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { PairingCode } from "../pairing/PairingCode";
import { SshCodes } from "./SshCodes";
import { SshHostField } from "./SshHostField";

export function AddMachineDialog({
  open,
  machines,
  source,
  known,
  onAdded,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly machines: Pick<Machines, "add" | "sshHosts">;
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
  const [hosts, setHosts] = useState<readonly string[]>([]);
  const { sshHosts } = machines;

  const apply = (event: AddEvent): void => {
    const next = addDialogStep(held.current, event);
    held.current = next.dialog;
    setDialog(next.dialog);
    if (next.submit !== null) flow.current?.submit(next.submit);
    if (next.ssh !== null) flow.current?.submitSsh(next.ssh);
    if (next.approve) flow.current?.approve();
    if (next.cancel) flow.current?.cancel();
  };

  useEffect(() => {
    if (!open || sshHosts === null) return;
    let live = true;
    void sshHosts().then(
      (found) => {
        if (live) setHosts(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [open, sshHosts]);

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
  const busy =
    dialog.stage === "connecting" ||
    dialog.stage === "confirming" ||
    dialog.stage === "preparing" ||
    dialog.stage === "comparing";
  const entering = dialog.stage === "link" || dialog.stage === "ssh";
  const typed = dialog.stage === "link" ? dialog.link : dialog.stage === "ssh" ? dialog.host : "";
  const way: AddWay = dialog.stage === "ssh" ? "ssh" : "link";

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
            {dialog.stage === "comparing" ? (
              codesMatch(dialog) ? (
                <DialogButton
                  primary
                  disabled={dialog.approving}
                  onClick={() => {
                    apply({ kind: "approve" });
                  }}
                >
                  {dialog.approving ? t.approving : t.approve}
                </DialogButton>
              ) : null
            ) : busy ? null : (
              <DialogButton
                primary
                type="submit"
                form={id}
                disabled={!entering || typed.trim() === ""}
              >
                {t.next}
              </DialogButton>
            )}
          </>
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-2 px-2.5 pt-1 pb-2" data-slot="add-machine">
        {entering && sshHosts !== null ? (
          <Segmented<AddWay>
            label={t.title}
            value={way}
            options={[
              { value: "link", label: t.byInvite },
              { value: "ssh", label: t.overSsh },
            ]}
            onValueChange={(next) => {
              apply({ kind: "way", way: next });
            }}
          />
        ) : null}
        {dialog.stage === "link" || dialog.stage === "ssh" ? (
          <form id={id} className="flex min-w-0 flex-col gap-1.5" onSubmit={submit}>
            <label htmlFor={`${id}-${dialog.stage}`} className="text-ui-label">
              {dialog.stage === "link" ? t.link : t.sshHost}
            </label>
            {dialog.stage === "link" ? (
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
            ) : (
              <SshHostField
                id={`${id}-ssh`}
                value={dialog.host}
                hosts={hosts}
                placeholder={t.sshPlaceholder}
                invalid={dialog.problem !== null}
                onChange={(host) => {
                  apply({ kind: "host", host });
                }}
              />
            )}
            {dialog.problem === null ? null : (
              <p role="alert" className="text-ui-caption text-destructive [overflow-wrap:anywhere]">
                {dialog.detail === null
                  ? t.problems[dialog.problem]
                  : `${t.problems[dialog.problem]} · ${dialog.detail}`}
              </p>
            )}
          </form>
        ) : dialog.stage === "preparing" ? (
          <p
            role="status"
            data-stage={dialog.progress ?? "checking"}
            className="ink-busy py-3 text-ui-body text-muted-foreground"
          >
            {dialog.progress === "connecting"
              ? t.connecting
              : t.stages[dialog.progress ?? "checking"]}
          </p>
        ) : dialog.stage === "comparing" ? (
          <SshCodes dialog={dialog} />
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
