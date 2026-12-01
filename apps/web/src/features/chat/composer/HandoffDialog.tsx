import { ArrowLeftRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { useReadable } from "../../../hooks/use-readable";
import type { EnvironmentClient } from "../../../platform/contract";
import { SettingsDialog } from "../../../design-system/dialogs";
import {
  type Conversation,
  type ExecutorChoice,
  type HandoffChoice,
  type HandoffPreview,
  type Language,
  Refusal,
  format,
  gate,
  sentence,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { explain } from "../../../shared/i18n/conversations";

const obstacleErrors: Readonly<Record<string, string>> = {
  executor_unavailable: "err.binding.executor_unavailable",
  untrusted_workspace: "err.binding.untrusted_workspace",
  version_blocked: "err.binding.version_blocked",
  policy_unavailable: "err.policy.preset_unavailable",
};

export function HandoffDialog({
  client,
  conversation,
  to,
  name,
  language,
  onClose,
}: {
  readonly client: Pick<
    EnvironmentClient,
    "state" | "previewHandoff" | "commitHandoff" | "interruptTurn"
  >;
  readonly conversation: Conversation;
  readonly to: ExecutorChoice;
  readonly name: string;
  readonly language: Language;
  readonly onClose: () => void;
}) {
  const text = useText();
  const h = text.handoff;
  const [choice, setChoice] = useState<HandoffChoice>({});
  const [version, refresh] = useState(0);
  const [plan, setPlan] = useState<{
    readonly choice: HandoffChoice;
    readonly value: HandoffPreview;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const { conv_id: id, running_turn, binding_seq, handoff_seq } = conversation;
  const preview = plan?.choice === choice ? plan.value : null;
  useEffect(() => {
    let active = true;
    setPlan(null);
    const load = (): void => {
      client.previewHandoff(id, to, choice).then(
        (value) => {
          if (active) setPlan({ choice, value });
        },
        (error: unknown) => {
          if (active) setFailure(error);
        },
      );
    };
    const timer = window.setTimeout(load, choice.user_notes === undefined ? 0 : 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [client, id, to, choice, version, running_turn, binding_seq, handoff_seq]);

  const change = (next: HandoffChoice): void => {
    setFailure(null);
    setChoice(next);
  };
  const stopFirst = preview?.blocked_by.length === 1 && preview.blocked_by[0] === "turn_active";
  const submit = async (): Promise<void> => {
    if (!preview || saving) return;
    setFailure(null);
    setSaving(true);
    try {
      if (stopFirst) {
        await client.interruptTurn(id, "handoff");
      } else if (preview.committable) {
        await client.commitHandoff(id, to, { ...choice, expect_digest: preview.digest });
        onClose();
      }
    } catch (error) {
      setFailure(error);
      if (error instanceof Refusal && error.key === "err.handoff.preview_stale") {
        setPlan(null);
        refresh((current) => current + 1);
      }
    } finally {
      setSaving(false);
    }
  };
  const environment = useReadable(client.state);
  const gateReason = gate(environment, "restricted");
  const tierReason =
    environment.session?.effective_tier === "restricted" &&
    preview?.assurance !== undefined &&
    preview.assurance !== "os_kraka" &&
    preview.assurance !== "os_executor";
  const canSubmit =
    !saving &&
    !gateReason &&
    !tierReason &&
    (preview?.committable || (stopFirst && conversation.status !== "stopping"));
  const lossText = (loss: HandoffPreview["losses"][number]): string => {
    if (loss.type === "assurance_lower") {
      if (preview?.assurance === "os_executor") return h.agentSandbox(name);
      return preview?.assurance ? text.list.guards[preview.assurance] : h.protection;
    }
    if (loss.type === "background_job") return h.jobs(loss.count, name);
    const message =
      sentence(language, `enum.HandoffLoss.${loss.type}`) ??
      sentence(language, "enum.HandoffLoss.unknown") ??
      loss.type;
    return format(message, { type: loss.type, n: loss.count, d: loss.detail ?? "" }, language);
  };
  return (
    <SettingsDialog
      open
      icon={ArrowLeftRight}
      title={h.title(name)}
      description={h.hint(name)}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      actions={
        <>
          <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>
            {text.list.cancel}
          </Button>
          <Button
            size="sm"
            disabled={!canSubmit}
            onClick={() => {
              void submit();
            }}
          >
            {stopFirst ? h.stop : h.confirm}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[63dvh] min-w-0 flex-col gap-3 overflow-y-auto rounded-lg bg-(--sheet) p-3 text-ui-body">
        <label className="grid gap-1.5 text-ui-label">
          {h.note(name)}
          <textarea
            rows={2}
            maxLength={8000}
            disabled={saving}
            value={choice.user_notes ?? ""}
            onChange={({ currentTarget }) => {
              change({ ...choice, user_notes: currentTarget.value });
            }}
            className="rounded-md bg-(--control) px-2 py-1.5 text-ui-body outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          />
        </label>
        {preview?.losses
          .filter((loss) => loss.level !== "info")
          .map((loss) => (
            <p
              key={loss.type}
              className={
                loss.level === "blocker"
                  ? "text-ui-label text-destructive"
                  : "text-ui-label text-foreground"
              }
            >
              {lossText(loss)}
            </p>
          ))}
        {preview?.blockers.map((blocker) =>
          blocker.actions.map((action) => (
            <label key={blocker.type + action} className="flex items-start gap-2 text-ui-label">
              <input
                type="checkbox"
                disabled={saving}
                checked={
                  choice.dispositions?.some(
                    (d) => d.type === blocker.type && d.action === action,
                  ) ?? false
                }
                onChange={(event) => {
                  const rest = (choice.dispositions ?? []).filter((d) => d.type !== blocker.type);
                  change({
                    ...choice,
                    dispositions: event.target.checked
                      ? [...rest, { type: blocker.type, action }]
                      : rest,
                  });
                }}
              />
              {blocker.type === "task_unavailable"
                ? h.askNext
                : blocker.type === "window_too_small"
                  ? h.useWindow
                  : h.proceed}
            </label>
          )),
        )}
        {preview?.blocked_by
          .filter((reason) => reason !== "blockers_unresolved")
          .map((reason) => (
            <p key={reason} className="text-ui-body">
              {reason === "turn_active"
                ? h.interrupt
                : reason === "handoff_pending"
                  ? h.pendingBefore
                  : (sentence(
                      language,
                      obstacleErrors[reason] ?? `enum.HandoffBlocked.${reason}`,
                    ) ?? sentence(language, "enum.HandoffBlocked.unknown"))}
            </p>
          ))}
        {conversation.agents_open > 0 ? (
          <p className="text-ui-caption text-muted-foreground">
            {h.agents(conversation.agents_open)}
          </p>
        ) : null}
        {gateReason || tierReason ? (
          <p className="text-ui-caption text-muted-foreground">
            {text.list.reasons[gateReason ?? "need_full"]}
          </p>
        ) : null}
        {failure !== null ? (
          <p role="alert" className="text-ui-label text-destructive">
            {failure instanceof Refusal && failure.key === "err.handoff.preview_stale"
              ? h.stale
              : explain(text, language, failure)}
            {preview === null ? (
              <button
                type="button"
                className="ml-2 underline"
                onClick={() => {
                  setFailure(null);
                  refresh((current) => current + 1);
                }}
              >
                {h.retry}
              </button>
            ) : null}
          </p>
        ) : preview === null ? (
          <p role="status" className="text-ui-caption text-muted-foreground">
            {h.preparing}
          </p>
        ) : null}
        <details className="min-w-0 text-ui-caption text-muted-foreground">
          <summary className="cursor-pointer text-ui-label text-foreground">{h.package}</summary>
          <div className="mt-2 grid gap-2">
            <label className="flex flex-wrap items-center gap-2">
              {h.size}
              <select
                disabled={saving}
                value={choice.tier ?? "auto"}
                className="rounded-md bg-(--control) p-1 text-ui-label text-foreground"
                onChange={({ currentTarget }) => {
                  const value = currentTarget.value;
                  const next = { ...choice };
                  if (value === "small" || value === "medium" || value === "large")
                    next.tier = value;
                  else delete next.tier;
                  change(next);
                }}
              >
                <option value="auto">
                  {text.general.clock.choices.auto}
                  {preview && choice.tier === undefined ? ` · ${h.tiers[preview.tier]}` : ""}
                </option>
                {Object.entries(h.tiers).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {preview ? (
              <>
                <p>{h.estimate(preview.est_tokens.low, preview.est_tokens.high)}</p>
                {preview.assurance &&
                !preview.losses.some((loss) => loss.type === "assurance_lower") ? (
                  <p>{text.list.guards[preview.assurance]}</p>
                ) : null}
                {preview.losses
                  .filter((loss) => loss.level === "info")
                  .map((loss) => (
                    <p key={loss.type}>{lossText(loss)}</p>
                  ))}
                <p>{h.quotes}</p>
                <pre className="rounded-md bg-(--control) p-2 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                  {preview.package.text}
                </pre>
              </>
            ) : null}
          </div>
        </details>
      </div>
    </SettingsDialog>
  );
}
