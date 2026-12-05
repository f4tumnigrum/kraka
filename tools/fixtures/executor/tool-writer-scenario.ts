import * as v from "valibot";
import type { WriterSetup } from "@kraka/daemon/testing";

export type ToolWriterProbe = NonNullable<WriterSetup["probe"]>;

export type ToolWriterScenario = (context: {
  publish: (event: object) => void;
  parameters: readonly string[];
}) => {
  probe: ToolWriterProbe;
  perform(message: unknown): unknown;
  beforeClose?(): void;
};

const closing = v.object({ action: v.literal("close") });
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
