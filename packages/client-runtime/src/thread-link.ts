import { EnvironmentIdSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";

function encodeSegment(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function formatThreadLink({
  environmentId,
  threadId,
}: {
  environmentId: v.InferOutput<typeof EnvironmentIdSchema>;
  threadId: v.InferOutput<typeof ThreadIdSchema>;
}) {
  return `kraka://thread/${encodeSegment(environmentId)}/${encodeSegment(threadId)}`;
}

export function parseThreadLink(raw: string) {
  const match = /^kraka:\/\/thread\/([^/?#]+)\/([^/?#]+)$/u.exec(raw);
  if (!match) throw Error("Invalid thread link");
  const environmentSegment = match[1],
    threadSegment = match[2];
  if (!environmentSegment || !threadSegment) throw Error("Invalid thread link");
  try {
    return {
      environmentId: v.parse(EnvironmentIdSchema, decodeURIComponent(environmentSegment)),
      threadId: v.parse(ThreadIdSchema, decodeURIComponent(threadSegment)),
    };
  } catch {
    throw Error("Invalid thread link");
  }
}
