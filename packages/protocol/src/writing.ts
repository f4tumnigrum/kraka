import * as v from "valibot";
import { CommandIdSchema, ObjectVersionSchema, ProjectIdSchema, ThreadIdSchema } from "./ids";
import { WritingModelSelectionSchema, WritingTaskSchema } from "./settings";

const text = v.pipe(v.string(), v.minLength(1));
/** A thread title names its thread. The other purposes may name a thread or only the project. */
export const WritingTargetSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("project"), projectId: ProjectIdSchema }),
  v.strictObject({
    kind: v.literal("thread"),
    projectId: ProjectIdSchema,
    threadId: ThreadIdSchema,
  }),
]);
export type WritingTarget = v.InferOutput<typeof WritingTargetSchema>;
/** The purpose fixes the setting that selects the model. The request carries no instance, model or credential. */
export const WritingGenerateSchema = v.strictObject({
  target: WritingTargetSchema,
  task: WritingTaskSchema,
  source: v.strictObject({ text, version: ObjectVersionSchema }),
  /** The title's thread version, or the stored draft's version. "0" names a draft that does not exist yet. */
  destinationVersion: ObjectVersionSchema,
});
export type WritingGenerate = v.InferOutput<typeof WritingGenerateSchema>;

/** Classes before `unsupported` are found by the environment's own recheck. The rest come from the executor. */
export const WRITING_REFUSAL_CLASSES = [
  "instanceUnavailable",
  "notInstalled",
  "notAuthenticated",
  "textGenerationUnsupported",
  "modelNotListed",
  "modelUnavailable",
  "unsupportedOptions",
  "staleCapability",
  "blankOutput",
  "unsupported",
  "usageLimited",
  "requestExpired",
  "invalidState",
  "operationRejected",
] as const;
export const WritingRefusalSchema = v.strictObject({
  class: v.picklist(WRITING_REFUSAL_CLASSES),
  /** The executor's own words when it refused, or the reason the environment found. */
  executorError: v.nullable(v.string()),
});
export type WritingRefusal = v.InferOutput<typeof WritingRefusalSchema>;

export const WritingOutcomeSchema = v.variant("kind", [
  v.pipe(
    v.strictObject({
      kind: v.literal("completed"),
      text,
      /** The destination now holds this text at the given version. */
      status: v.literal("applied"),
      destinationVersion: ObjectVersionSchema,
    }),
    v.description("The source and destination were unchanged, so the text was written."),
  ),
  v.pipe(
    v.strictObject({
      kind: v.literal("completed"),
      text,
      status: v.literal("stale"),
      /** Which revision moved while the model was writing. */
      changed: v.tupleWithRest(
        [v.picklist(["source", "destination"])],
        v.picklist(["source", "destination"]),
      ),
      /** The destination kept its newer text at this version. */
      destinationVersion: ObjectVersionSchema,
    }),
    v.description("The text is returned for the user to use. Nothing was overwritten."),
  ),
  v.strictObject({ kind: v.literal("refused"), refusal: WritingRefusalSchema }),
  v.pipe(
    v.strictObject({ kind: v.literal("unknown") }),
    v.description(
      "The request may have reached the model. It is not sent again under this command ID.",
    ),
  ),
]);
export type WritingOutcome = v.InferOutput<typeof WritingOutcomeSchema>;

/** The stored result of one writing request. A repeat of the command returns it unchanged. */
export const WritingResultSchema = v.strictObject({
  kind: v.literal("writingGenerated"),
  requestId: CommandIdSchema,
  task: WritingTaskSchema,
  target: WritingTargetSchema,
  /** What the purpose's setting resolved to when the request was accepted. */
  model: WritingModelSelectionSchema,
  sourceVersion: ObjectVersionSchema,
  outcome: WritingOutcomeSchema,
});
export type WritingResult = v.InferOutput<typeof WritingResultSchema>;

export const writingSchemas = {
  WritingTarget: WritingTargetSchema,
  WritingGenerate: WritingGenerateSchema,
  WritingRefusal: WritingRefusalSchema,
  WritingOutcome: WritingOutcomeSchema,
  WritingResult: WritingResultSchema,
};
