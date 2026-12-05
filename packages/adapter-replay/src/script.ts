import * as v from "valibot";
import { ToolActivityFileChangeSchema } from "@kraka/protocol";
import { assertFakeCredentials } from "./fixture-credentials";

const text = v.pipe(v.string(), v.minLength(1));
const id = v.pipe(v.string(), v.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/));
const millis = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(600000));
const tokens = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(100_000_000));
const branch = { when: v.optional(v.picklist(["allow", "deny"])) };

export const ScriptHeaderSchema = v.strictObject({
  kind: v.literal("header"),
  family: v.literal("replay"),
  protocol: v.literal("Kraka replay script v1"),
  sourceRevision: text,
  scenario: id,
  description: text,
  model: v.strictObject({ id, displayName: text, contextWindowTokens: v.optional(tokens) }),
  derivedFrom: v.array(
    v.pipe(v.string(), v.regex(/^fixtures\/executors\/[a-z-]+\/[a-z-]+\.jsonl$/)),
  ),
});
const question = v.strictObject({
  key: text,
  text,
  choices: v.array(text),
});
export const ScriptStepSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("turn"), prompt: text, lost: v.optional(v.literal(true)) }),
  v.strictObject({
    kind: v.picklist(["text", "reasoning"]),
    id,
    deltas: v.pipe(v.array(v.string()), v.minLength(1)),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("command"),
    id,
    command: text,
    cwd: v.optional(text),
    output: v.array(v.string()),
    exitCode: v.pipe(v.number(), v.safeInteger()),
    durationMs: v.optional(millis),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("edit"),
    id,
    changes: v.pipe(v.array(ToolActivityFileChangeSchema), v.minLength(1)),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("approval"),
    id,
    tool: v.picklist(["command", "file"]),
    command: v.nullable(text),
    paths: v.array(text),
    reason: v.nullable(text),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("question"),
    id,
    questions: v.tupleWithRest([question], question),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("task"),
    id,
    description: text,
    deltas: v.pipe(v.array(v.string()), v.minLength(1)),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("usage"),
    scope: v.optional(v.picklist(["round", "session"])),
    counters: v.strictObject({
      uncachedInput: tokens,
      cacheRead: v.optional(tokens),
      cacheWrite: v.optional(tokens),
      output: tokens,
      reasoning: v.optional(tokens),
    }),
    cost: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(1_000_000))),
    currency: v.optional(v.pipe(v.string(), v.regex(/^[A-Z]{3}$/))),
    ...branch,
  }),
  v.strictObject({
    kind: v.literal("context"),
    usedTokens: tokens,
    windowTokens: v.optional(tokens),
    autoCompactAt: v.optional(tokens),
    ...branch,
  }),
  v.strictObject({ kind: v.literal("wait"), ms: millis, ...branch }),
  v.strictObject({ kind: v.literal("hold"), ...branch }),
]);
export type ScriptHeader = v.InferOutput<typeof ScriptHeaderSchema>;
export type ScriptStep = v.InferOutput<typeof ScriptStepSchema>;
export type ScriptTurn = {
  readonly prompt: string;
  readonly lost?: true;
  readonly steps: readonly ScriptStep[];
};
export type ReplayScript = {
  readonly header: ScriptHeader;
  readonly turns: readonly ScriptTurn[];
};

const RowSchema = v.looseObject({ kind: v.string(), seq: v.number() });

export function parseReplayScript(source: string): ReplayScript {
  const lines = source.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (!lines.length) throw Error("Expected a header at EOF at line 1");
  const row = (index: number): unknown => {
    const line = lines[index];
    if (!line?.trim()) throw Error(`Empty JSONL row at line ${index + 1}`);
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw Error(`Invalid JSON at line ${index + 1}`);
    }
    assertFakeCredentials(value, `line ${index + 1}`);
    return value;
  };
  const head = v.safeParse(ScriptHeaderSchema, row(0));
  if (!head.success)
    throw Error(`Invalid script header at line 1: ${v.getDotPath(head.issues[0]) ?? "header"}`);
  const turns: { prompt: string; lost?: true; steps: ScriptStep[] }[] = [];
  const ids = new Set<string>();
  for (let index = 1; index < lines.length; index++) {
    const raw = row(index);
    const framed = v.safeParse(RowSchema, raw);
    if (!framed.success || framed.output.seq !== index)
      throw Error(`Unexpected step sequence at line ${index + 1}`);
    const { seq: _seq, ...body } = framed.output;
    const parsed = v.safeParse(ScriptStepSchema, body);
    if (!parsed.success)
      throw Error(`Invalid step at line ${index + 1}: ${v.getDotPath(parsed.issues[0]) ?? "kind"}`);
    const step = parsed.output;
    if (step.kind === "turn") {
      turns.push({ prompt: step.prompt, ...(step.lost ? { lost: true } : {}), steps: [] });
      continue;
    }
    const turn = turns.at(-1);
    if (!turn) throw Error(`Expected a turn before line ${index + 1}`);
    if ("id" in step) {
      const key = `${turns.length}:${step.id}`;
      if (ids.has(key) && !step.when) throw Error(`Repeated step id at line ${index + 1}`);
      ids.add(key);
    }
    if (step.when && !turn.steps.some((prior) => prior.kind === "approval" && !prior.when))
      throw Error(`Expected an approval before the branch at line ${index + 1}`);
    turn.steps.push(step);
  }
  if (!turns.length) throw Error(`Expected a turn at EOF at line ${lines.length + 1}`);
  return Object.freeze({ header: head.output, turns: Object.freeze(turns) });
}
