import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import type { AdapterAttachment, AdapterInput, FrozenDelivery } from "@kraka/environment";
import type { AcpNegotiation } from "./negotiation";

type Carrier = FrozenDelivery["parts"][number]["carrier"];
type Input = Pick<AcpNegotiation, "image" | "embeddedContext">;
export type AcpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: string; data: string }
  | { type: "resource_link"; uri: string; name: string; mimeType: string; size: number }
  | {
      type: "resource";
      resource:
        | { uri: string; mimeType: string; text: string }
        | { uri: string; mimeType: string; blob: string };
    };

/** A prompt line carries at most 16 MiB. Base64 needs four bytes for every three. */
const embeddedLimit = 11 * 1024 * 1024;
const textual = (mediaType: string) =>
  mediaType.startsWith("text/") || /^application\/(json|xml|yaml|toml)\b/.test(mediaType);

function utf8(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The carrier this peer will receive for one claimed attachment. Embedded bytes are recorded by
 * digest. A link records the path that was sent, which is never proof that the peer read it.
 */
export function acpAttachmentCarrier(attachment: AdapterAttachment, negotiated: Input): Carrier {
  const { reference, mediaType, byteLength, digest, path } = attachment;
  if (reference.kind === "image") {
    if (!mediaType.startsWith("image/"))
      return { kind: "omitted", reason: "The attachment is marked as an image but is not one." };
    if (!negotiated.image)
      return { kind: "omitted", reason: "The peer does not accept image input." };
    return byteLength > embeddedLimit
      ? { kind: "omitted", reason: "The image is too large for one ACP prompt." }
      : { kind: "bytes", digest, byteLength };
  }
  if (negotiated.embeddedContext && byteLength <= embeddedLimit)
    return { kind: "bytes", digest, byteLength };
  return { kind: "executorPath", path, digest };
}

/**
 * Turns the claimed attachments of one input into prompt blocks, or refuses the whole input.
 * Nothing is written before every attachment has a carrier and its stored bytes match the upload.
 */
export async function acpAttachmentBlocks(
  input: Pick<AdapterInput, "attachments">,
  carriers: readonly AdapterAttachment[],
  negotiated: Input,
): Promise<{ kind: "ok"; blocks: AcpContentBlock[] } | { kind: "refused"; message: string }> {
  const refused = (message: string) => ({ kind: "refused", message }) as const;
  const blocks: AcpContentBlock[] = [];
  let embedded = 0;
  for (const reference of input.attachments) {
    const attachment = carriers.find((item) => Bun.deepEquals(item.reference, reference));
    if (!attachment) return refused("An attachment has no carrier this peer accepts.");
    const carrier = acpAttachmentCarrier(attachment, negotiated);
    if (carrier.kind === "omitted") return refused(carrier.reason);
    if (!isAbsolute(attachment.path)) return refused("An attachment is not stored on this host.");
    const file = Bun.file(attachment.path);
    if (!(await file.exists()) || file.size !== attachment.byteLength)
      return refused("An attachment is no longer stored as it was uploaded.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== attachment.digest)
      return refused("An attachment no longer matches the digest recorded at its upload.");
    const uri = pathToFileURL(attachment.path).href;
    if (carrier.kind !== "bytes") {
      blocks.push({
        type: "resource_link",
        uri,
        name: reference.id,
        mimeType: attachment.mediaType,
        size: attachment.byteLength,
      });
      continue;
    }
    embedded += attachment.byteLength;
    if (embedded > embeddedLimit) return refused("The attachments are too large for one prompt.");
    const data = () => Buffer.from(bytes).toString("base64");
    if (reference.kind === "image") {
      blocks.push({ type: "image", mimeType: attachment.mediaType, data: data() });
      continue;
    }
    // Text that is not valid UTF-8 travels as bytes, so the peer never receives altered content.
    const text = textual(attachment.mediaType) ? utf8(bytes) : null;
    const resource = { uri, mimeType: attachment.mediaType };
    blocks.push({
      type: "resource",
      resource: text === null ? { ...resource, blob: data() } : { ...resource, text },
    });
  }
  return { kind: "ok", blocks };
}
