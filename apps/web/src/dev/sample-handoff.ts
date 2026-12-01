import type { EnvironmentClient } from "../platform/contract";
import {
  type Assurance,
  type Conversation,
  type Environment,
  type ExecutorChoice,
  type HandoffChoice,
  type HandoffPreview,
  Refusal,
  candidatesOf,
  choiceOf,
  gate,
  missingOf,
  sameExecutor,
} from "@kraka/interface-core";

const strength: Record<Assurance, number> = { none: 0, gate: 1, os_executor: 2, os_kraka: 3 };

function checkedRow(environment: Environment, id: string, write: boolean): Conversation {
  const reason = gate(environment, write ? "restricted" : "read_only");
  if (reason)
    throw new Refusal(reason === "offline" ? "local.client.offline" : "err.auth.tier_insufficient");
  const row = environment.conversations.find((item) => item.conv_id === id);
  if (!row) throw new Refusal("err.conv.not_found");
  if (row.parent) throw new Refusal("err.turn.subagent_restricted");
  if (row.imported) throw new Refusal("err.conv.imported_readonly");
  if (write && row.log_status !== "active")
    throw new Refusal(row.log_status === "damaged" ? "err.log.damaged" : "err.log.frozen");
  return row;
}

function plan(
  environment: Environment,
  row: Conversation,
  to: ExecutorChoice,
  choice: HandoffChoice,
) {
  const from = choiceOf(row);
  if (!from && row.binding_seq === undefined) throw new Refusal("err.handoff.source_invalid");
  if (from && sameExecutor(from, to)) throw new Refusal("err.handoff.target_invalid");
  const candidate = candidatesOf(environment).find((item) => sameExecutor(item.choice, to));
  const agent = candidate?.row.agents?.find((item) => item.name === to.acp_agent);
  const assurance = agent?.assurance ?? candidate?.row.assurance ?? "none";
  const blocked: string[] = [];
  const losses: HandoffPreview["losses"][number][] = [];
  const blockers: HandoffPreview["blockers"][number][] = [];
  const notes = choice.user_notes ?? "";
  const tier = choice.tier ?? "medium";
  const budget = { small: 3000, medium: 8000, large: 24000 }[tier];
  if (notes.length > 8000 || new TextEncoder().encode(notes).length / 4 > budget / 3) {
    throw new Refusal("err.handoff.notes_too_large", { max: Math.floor(budget / 3) });
  }
  if (row.running_turn !== undefined) blocked.push("turn_active");
  if (row.handoff_seq !== undefined) blocked.push("handoff_pending");
  if (missingOf(environment, to) !== null) blocked.push("executor_unavailable");
  const workspace = environment.workspaces.find((item) => item.workspace_id === row.workspace_id);
  const isolation = agent?.repo_config_isolation ?? candidate?.row.repo_config_isolation;
  if (workspace?.trust !== "trusted" && (isolation !== "full" || assurance === "none"))
    blocked.push("untrusted_workspace");
  if (assurance === "none" && row.policy?.preset !== "full_access")
    blocked.push("policy_unavailable");
  if (row.assurance && strength[assurance] < strength[row.assurance]) {
    losses.push({ type: "assurance_lower", level: "warning", count: 1, detail: assurance });
  }
  if (row.jobs_running > 0)
    losses.push({ type: "background_job", level: "warning", count: row.jobs_running });
  if (!row.title && !notes.trim()) {
    losses.push({ type: "task_unavailable", level: "blocker", count: 1 });
    blockers.push({ type: "task_unavailable", actions: ["proceed"] });
    if (
      !choice.dispositions?.some((d) => d.type === "task_unavailable" && d.action === "proceed")
    ) {
      blocked.push("blockers_unresolved");
    }
  }
  const text = [row.title, notes].filter(Boolean).join("\n\n");
  const bytes = new TextEncoder().encode(text).length;
  const result = {
    to,
    tier,
    mode: "full",
    package: { text },
    assurance,
    losses,
    blockers,
    est_tokens: { low: Math.ceil(bytes / 5), high: Math.ceil(bytes / 3) },
    committable: blocked.length === 0,
    blocked_by: blocked,
  } satisfies Omit<HandoffPreview, "digest">;
  const content = JSON.stringify([
    row.conv_id,
    row.binding_seq,
    from,
    to,
    tier,
    text,
    losses,
    row.workspace_id,
  ]);
  return { result, content };
}

async function digestOf(content: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return `sha256:${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function rebound(
  row: Conversation,
  target: ExecutorChoice | null,
  assurance: Assurance | undefined,
  seq: number,
): Conversation {
  const next: { -readonly [K in keyof Conversation]: Conversation[K] } = { ...row };
  delete next.executor;
  delete next.model;
  delete next.native_model;
  delete next.acp_agent;
  delete next.assurance;
  delete next.handoff_seq;
  return {
    ...next,
    ...target,
    ...(target && row.policy ? { policy: { preset: row.policy.preset } } : {}),
    ...(assurance ? { assurance } : {}),
    binding_seq: seq,
    status:
      target === null ? "unbound" : row.queue_state === "held" && row.queued > 0 ? "held" : "idle",
  };
}

export function sampleHandoffs(
  read: () => Environment,
  update: (id: string, change: (row: Conversation) => Conversation) => void,
) {
  const previous = new Map<string, Conversation>();
  const delivered = new Map<string, number>();
  let seq = 20000;
  const previewHandoff: EnvironmentClient["previewHandoff"] = async (id, to, choice) => {
    const env = read();
    const { result, content } = plan(env, checkedRow(env, id, false), to, choice);
    return { ...result, digest: await digestOf(content) };
  };
  const commitHandoff: EnvironmentClient["commitHandoff"] = async (id, to, choice) => {
    const env = read();
    const before = plan(env, checkedRow(env, id, true), to, choice);
    const digest = await digestOf(before.content);
    const current = read();
    const row = checkedRow(current, id, true);
    const { content, result } = plan(current, row, to, choice);
    if (content !== before.content || digest !== choice.expect_digest)
      throw new Refusal("err.handoff.preview_stale");
    if (
      current.session?.effective_tier !== "full" &&
      strength[result.assurance] < strength.os_executor
    ) {
      throw new Refusal("err.auth.tier_insufficient");
    }
    if (result.blocked_by.includes("turn_active")) throw new Refusal("err.conv.turn_active");
    if (result.blocked_by.includes("handoff_pending")) throw new Refusal("err.handoff.pending");
    if (result.blocked_by.includes("executor_unavailable"))
      throw new Refusal("err.binding.executor_unavailable");
    if (result.blocked_by.includes("untrusted_workspace"))
      throw new Refusal("err.binding.untrusted_workspace");
    if (result.blocked_by.includes("policy_unavailable"))
      throw new Refusal("err.policy.preset_unavailable");
    if (!result.committable) throw new Refusal("err.handoff.blocker_unresolved");
    previous.set(id, row);
    const handoff = ++seq;
    update(id, (old) => ({
      ...rebound(old, to, result.assurance, ++seq),
      handoff_seq: handoff,
      jobs_running: 0,
    }));
  };
  const cancelHandoff: EnvironmentClient["cancelHandoff"] = (id, handoff) => {
    const env = read();
    try {
      const current = checkedRow(env, id, true);
      const old = previous.get(id);
      if (current.handoff_seq !== handoff || !old) {
        throw new Refusal(
          delivered.get(id) === handoff ? "err.handoff.already_started" : "err.handoff.not_pending",
        );
      }
      const from = choiceOf(old);
      const available =
        from !== null && candidatesOf(env).some((c) => c.available && sameExecutor(c.choice, from));
      previous.delete(id);
      update(id, (row) =>
        rebound(row, available ? from : null, available ? old.assurance : undefined, ++seq),
      );
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const startTurn = (row: Conversation): Conversation => {
    if (row.handoff_seq === undefined) return row;
    delivered.set(row.conv_id, row.handoff_seq);
    previous.delete(row.conv_id);
    const rest = { ...row };
    delete rest.handoff_seq;
    return rest;
  };
  return { previewHandoff, commitHandoff, cancelHandoff, startTurn };
}
