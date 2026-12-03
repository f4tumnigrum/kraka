import {
  type ExecutorInstance,
  type Language,
  launchLine,
  launchWords,
} from "@kraka/interface-core";
import { SquareTerminal } from "lucide-react";
import { Button } from "../../components/ui/button";
import { ControlRow, Section } from "../../design-system/controls";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { EditableField } from "./EditableField";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorVariables } from "./ExecutorVariables";
import { FactRow } from "./FactRow";
import type { ExecutorEdit } from "./use-executor-edit";

export function ExecutorProgram({
  instance,
  edit,
  help,
  language,
  now,
  checks,
  onForget,
}: {
  readonly instance: ExecutorInstance;
  readonly edit: ExecutorEdit;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly now: number;
  readonly checks: boolean;
  readonly onForget: (() => void) | null;
}) {
  const text = useText();
  const words = text.executors;
  const { detail, readiness } = instance;
  const version = [
    detail.version,
    detail.advisedVersion === null ? null : words.advised(detail.advisedVersion),
  ].filter((part) => part !== null);
  return (
    <Section
      icon={SquareTerminal}
      title={words.program}
      data-section="program"
      action={
        checks ? (
          <Button
            variant="ghost"
            size="xs"
            disabled={readiness.checking}
            className={`${askQuiet} disabled:opacity-100`}
            onClick={() => {
              help.client.recheck([instance.id]).catch(() => undefined);
            }}
          >
            <span className={readiness.checking ? "ink-busy" : undefined}>
              {readiness.checking ? words.checking : words.checkAgain}
            </span>
          </Button>
        ) : undefined
      }
    >
      <FactRow label={words.path} note={edit.failed("program")}>
        <EditableField
          mono
          label={words.path}
          value={detail.program ?? ""}
          placeholder={words.automatic}
          allowed={edit.allowed}
          onCommit={(value) => edit.apply("program", { program: value === "" ? null : value })}
        />
      </FactRow>
      {edit.allowed || detail.home !== null ? (
        <FactRow label={words.home} note={edit.failed("home")}>
          <EditableField
            mono
            label={words.home}
            value={detail.home ?? ""}
            placeholder={words.automatic}
            allowed={edit.allowed}
            onCommit={(value) => edit.apply("home", { home: value === "" ? null : value })}
          />
        </FactRow>
      ) : null}
      {edit.allowed || detail.launch.length > 0 ? (
        <FactRow label={words.launch} note={edit.failed("launch")}>
          <EditableField
            mono
            label={words.launch}
            value={launchLine(detail.launch)}
            allowed={edit.allowed}
            onCommit={(value) => edit.apply("launch", { launch: launchWords(value) })}
          />
        </FactRow>
      ) : null}
      {detail.takesEndpoint ? (
        <FactRow label={words.endpoint} note={edit.failed("endpoint")}>
          <EditableField
            mono
            label={words.endpoint}
            value={detail.endpoint ?? ""}
            placeholder="http://127.0.0.1:4096"
            allowed={edit.allowed}
            onCommit={(value) => edit.apply("endpoint", { endpoint: value === "" ? null : value })}
          />
        </FactRow>
      ) : null}
      {edit.allowed || detail.variables.length > 0 ? (
        <ExecutorVariables
          variables={detail.variables}
          allowed={edit.allowed}
          note={edit.failed("variables")}
          onCommit={(variables) => edit.apply("variables", { variables })}
        />
      ) : null}
      {version.length === 0 ? null : (
        <FactRow label={words.version}>
          <span className="tabular-nums">{version.join(" · ")}</span>
        </FactRow>
      )}
      <FactRow label={words.source}>
        {detail.source === "added" ? words.added : words.found}
      </FactRow>
      {readiness.checkedAt === null ? null : (
        <FactRow label={words.lastChecked}>
          {timeLabel(text, language, now, readiness.checkedAt)}
        </FactRow>
      )}
      {onForget === null ? null : (
        <ControlRow
          title={words.forget}
          description={words.forgetBody}
          control={
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={onForget}
            >
              {words.forget}
            </Button>
          }
        />
      )}
    </Section>
  );
}
