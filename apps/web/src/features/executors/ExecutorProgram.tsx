import { type ExecutorInstance, launchLine, launchWords } from "@kraka/interface-core";
import { SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import { ControlRow, Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { EditField } from "./EditField";
import type { ExecutorEdit } from "./use-executor-edit";

function problem(note: string | null): ReactNode {
  return note === null ? undefined : <span className="text-destructive">{note}</span>;
}

export function ExecutorProgram({
  instance,
  edit,
}: {
  readonly instance: ExecutorInstance;
  readonly edit: ExecutorEdit;
}) {
  const text = useText();
  const words = text.executors;
  const { detail } = instance;
  return (
    <Section icon={SquareTerminal} title={words.program} data-section="program">
      <ControlRow
        title={words.path}
        description={problem(edit.failed("program"))}
        control={
          <EditField
            mono
            label={words.path}
            value={detail.program ?? ""}
            placeholder={words.automatic}
            allowed={edit.allowed}
            onCommit={(value) => edit.apply("program", { program: value === "" ? null : value })}
          />
        }
      />
      {edit.allowed || detail.home !== null ? (
        <ControlRow
          title={words.home}
          description={problem(edit.failed("home"))}
          control={
            <EditField
              mono
              label={words.home}
              value={detail.home ?? ""}
              placeholder={words.automatic}
              allowed={edit.allowed}
              onCommit={(value) => edit.apply("home", { home: value === "" ? null : value })}
            />
          }
        />
      ) : null}
      {edit.allowed || detail.launch.length > 0 ? (
        <ControlRow
          title={words.launch}
          description={problem(edit.failed("launch"))}
          control={
            <EditField
              mono
              label={words.launch}
              value={launchLine(detail.launch)}
              placeholder={words.empty}
              allowed={edit.allowed}
              onCommit={(value) => edit.apply("launch", { launch: launchWords(value) })}
            />
          }
        />
      ) : null}
      {detail.takesEndpoint ? (
        <ControlRow
          title={words.endpoint}
          description={problem(edit.failed("endpoint"))}
          control={
            <EditField
              mono
              label={words.endpoint}
              value={detail.endpoint ?? ""}
              placeholder={words.automatic}
              allowed={edit.allowed}
              onCommit={(value) =>
                edit.apply("endpoint", { endpoint: value === "" ? null : value })
              }
            />
          }
        />
      ) : null}
    </Section>
  );
}
