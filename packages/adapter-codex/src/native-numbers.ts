// Reads the counts and times Codex sends. A field can be absent or not a number, so a schema
// takes it as unknown and these return null for anything but a nonnegative safe integer.
import * as v from "valibot";

export const optionalField = v.optional(v.unknown());
export function nonnegative(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
export function unixSeconds(raw: unknown) {
  const seconds = nonnegative(raw);
  return seconds === null ? null : nonnegative(seconds * 1000);
}
const tokens = v.object({
  inputTokens: optionalField,
  cachedInputTokens: optionalField,
  cacheWriteInputTokens: optionalField,
  outputTokens: optionalField,
  reasoningOutputTokens: optionalField,
  totalTokens: optionalField,
});
export function normalizedTokens(value: unknown) {
  const t = v.parse(tokens, value),
    input = nonnegative(t.inputTokens),
    cached = nonnegative(t.cachedInputTokens),
    write = t.cacheWriteInputTokens === undefined ? 0 : nonnegative(t.cacheWriteInputTokens);
  return {
    uncachedInput:
      input !== null && cached !== null && write !== null && cached + write <= input
        ? input - cached - write
        : null,
    cacheRead: cached !== null && (input === null || cached <= input) ? cached : null,
    cacheWrite: write,
    output: nonnegative(t.outputTokens),
    reasoning: nonnegative(t.reasoningOutputTokens),
    total: nonnegative(t.totalTokens),
  };
}
