import * as v from "valibot";
import { CommandIdSchema, ObjectVersionSchema, ProjectIdSchema, ThreadIdSchema } from "./ids";
import { WritingModelSelectionSchema, WritingTaskSchema } from "./settings";

const text = v.pipe(v.string(), v.minLength(1));
export const WritingTargetSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("project"), projectId: ProjectIdSchema }),
  v.strictObject({
    kind: v.literal("thread"),
    projectId: ProjectIdSchema,
    threadId: ThreadIdSchema,
  }),
]);
export type WritingTarget = v.InferOutput<typeof WritingTargetSchema>;
export const WritingGenerateSchema = v.strictObject({
  target: WritingTargetSchema,
  task: WritingTaskSchema,
  source: v.strictObject({ text, version: ObjectVersionSchema }),
  destinationVersion: ObjectVersionSchema,
});
export type WritingGenerate = v.InferOutput<typeof WritingGenerateSchema>;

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
  executorError: v.nullable(v.string()),
});
export type WritingRefusal = v.InferOutput<typeof WritingRefusalSchema>;

export const WritingOutcomeSchema = v.variant("kind", [
  v.pipe(
    v.strictObject({
      kind: v.literal("completed"),
      text,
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
      changed: v.tupleWithRest(
        [v.picklist(["source", "destination"])],
        v.picklist(["source", "destination"]),
      ),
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

export const WritingResultSchema = v.strictObject({
  kind: v.literal("writingGenerated"),
  requestId: CommandIdSchema,
  task: WritingTaskSchema,
  target: WritingTargetSchema,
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
