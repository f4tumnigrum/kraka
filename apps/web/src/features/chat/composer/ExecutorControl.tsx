import { useEffect, useRef, useState } from "react";
import {
  type Catalog,
  type ExecutorPick,
  type Language,
  type SwitchPreview,
  type ThreadFacts,
  samePick,
} from "@kraka/interface-core";
import type { ThreadSession } from "../../../platform/contract";
import type { ExecutorHelp } from "../../executors/executor-help";
import { ExecutorMenu } from "./ExecutorMenu";
import { SwitchDialog } from "./SwitchDialog";

interface Switching {
  readonly pick: ExecutorPick;
  readonly quiet: boolean;
  readonly preview: SwitchPreview | null;
  readonly failure: { readonly error: unknown } | null;
  readonly busy: boolean;
}

export function ExecutorControl({
  session,
  catalog,
  facts,
  language,
  help,
  open,
  onOpenChange,
}: {
  readonly help: ExecutorHelp;
  readonly session: Pick<ThreadSession, "previewSwitch" | "switchSession">;
  readonly catalog: Catalog;
  readonly facts: ThreadFacts | null;
  readonly language: Language;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [switching, setSwitching] = useState<Switching | null>(null);
  const turn = useRef(0);
  const current = facts?.executor ?? null;

  useEffect(
    () => () => {
      turn.current += 1;
    },
    [],
  );

  const commit = (mine: number, previewId: string): void => {
    setSwitching((now) => (now === null ? now : { ...now, busy: true }));
    session.switchSession(previewId).then(
      () => {
        if (turn.current === mine) {
          setSwitching(null);
        }
      },
      (error: unknown) => {
        if (turn.current === mine) {
          setSwitching((now) =>
            now === null ? now : { ...now, quiet: false, busy: false, failure: { error } },
          );
        }
      },
    );
  };

  const ask = (pick: ExecutorPick): void => {
    if (samePick(current, pick)) {
      return;
    }
    turn.current += 1;
    const mine = turn.current;
    const quiet = current !== null && current.instanceId === pick.instanceId;
    setSwitching({ pick, quiet, preview: null, failure: null, busy: false });
    session.previewSwitch(pick).then(
      (preview) => {
        if (turn.current !== mine) {
          return;
        }
        if (quiet && preview.kind === "changeModel") {
          commit(mine, preview.id);
          return;
        }
        setSwitching({ pick, quiet: false, preview, failure: null, busy: false });
      },
      (error: unknown) => {
        if (turn.current === mine) {
          setSwitching({ pick, quiet: false, preview: null, failure: { error }, busy: false });
        }
      },
    );
  };

  const close = (): void => {
    turn.current += 1;
    setSwitching(null);
  };
  const target = catalog.executors.find((known) => known.id === switching?.pick.instanceId);
  const model = target?.models.find((known) => known.id === switching?.pick.model?.id);

  return (
    <>
      <ExecutorMenu
        open={open}
        onOpenChange={onOpenChange}
        catalog={catalog}
        pick={switching?.quiet === true ? switching.pick : current}
        side="top"
        language={language}
        help={help}
        onPick={ask}
      />
      {switching === null || switching.quiet ? null : (
        <SwitchDialog
          name={
            target === undefined
              ? switching.pick.instanceId
              : target.id === current?.instanceId && model !== undefined
                ? model.name
                : target.name
          }
          preview={switching.preview}
          failure={switching.failure}
          busy={switching.busy}
          language={language}
          onConfirm={() => {
            if (switching.preview !== null) {
              commit(turn.current, switching.preview.id);
            }
          }}
          onClose={close}
        />
      )}
    </>
  );
}
