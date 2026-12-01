import * as v from "valibot";
import type { WriterSetup } from "@kraka/daemon/testing";

/** The points where a scenario watches or holds its writer. */
export type ToolWriterProbe = NonNullable<WriterSetup["probe"]>;

/**
 * What one case needs from the writer a tool scenario starts: the points where it watches or
 * holds the writer, and the actions the test may ask of it. tool-writer.ts is the main program;
 * it starts the writer with the tool family, reports it ready and answers the test's messages.
 */
export type ToolWriterScenario = (context: {
  /** Sends one event to the test that started this writer. */
  publish: (event: object) => void;
  /** What followed the state directory on the command line. */
  parameters: readonly string[];
}) => {
  probe: ToolWriterProbe;
  /**
   * Performs one action the test asked for and returns what the acknowledgement carries. It
   * throws for a message it does not know. "close" never reaches it.
   *
   * An action that is done when this returns returns its result, not a promise of it: only then
   * is it acknowledged before the events it set off. A test reads the log's length after an
   * acknowledgement and waits for what comes after that.
   */
  perform(message: unknown): unknown;
  /** Lets go of everything the scenario holds. Runs before the writer closes. */
  beforeClose?(): void;
};

const closing = v.object({ action: v.literal("close") });
/**
 * Answers the messages of the test that started a tool writer. Each message has an `id` and an
 * `action`. The answer is `{ event: "ack", id, result }`, or `{ event: "error", id, reason }`
 * when the action threw. "close" lets the scenario go, closes the writer, acknowledges and then
 * leaves the channel.
 */
export function answerActions(
  scenario: Pick<ReturnType<ToolWriterScenario>, "perform" | "beforeClose">,
  writer: { close(): Promise<unknown> },
  channel: { publish(event: object): void; disconnect(): void },
) {
  return async (message: unknown) => {
    const { id } = v.parse(v.object({ id: v.string() }), message);
    const close = v.is(closing, message);
    try {
      let result: unknown = true;
      if (close) {
        scenario.beforeClose?.();
        await writer.close();
      } else {
        // Waited for only when the action itself waits. See `perform`.
        const outcome = scenario.perform(message);
        result = outcome instanceof Promise ? await outcome : outcome;
      }
      channel.publish({ event: "ack", id, result });
      if (close) channel.disconnect();
    } catch (e) {
      channel.publish({
        event: "error",
        id,
        reason: e instanceof Error ? e.message : "fixture failure",
      });
    }
  };
}
