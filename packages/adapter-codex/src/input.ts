import type { AdapterAttachment, AdapterInput } from "@kraka/environment";

type Item =
  | { type: "text"; text: string; text_elements: [] }
  | { type: "localImage"; path: string };
/**
 * A text item, then one item per claimed attachment in message order. An image is named by its
 * frozen local path, which Codex opens itself. Codex has no input variant for other file bytes: a
 * text file is expanded into the message and any other file is named by its path, which does not
 * prove that it was opened. Bytes that no longer match the digest recorded at upload are not sent.
 */
export async function codexInput(
  input: Pick<AdapterInput, "text" | "attachments">,
  carriers: readonly AdapterAttachment[] = [],
  accepts: { image: boolean; file: boolean },
): Promise<Item[] | null> {
  const items: Item[] = [{ type: "text", text: input.text, text_elements: [] }];
  for (const reference of input.attachments) {
    const carrier = carriers.find((c) => Bun.deepEquals(c.reference, reference));
    if (!carrier || !(reference.kind === "image" ? accepts.image : accepts.file)) return null;
    const bytes = await Bun.file(carrier.path)
      .bytes()
      .catch(() => null);
    if (
      !bytes ||
      bytes.length !== carrier.byteLength ||
      new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== carrier.digest
    )
      return null;
    if (reference.kind === "image") items.push({ type: "localImage", path: carrier.path });
    else if (reference.kind === "text")
      items.push({ type: "text", text: new TextDecoder().decode(bytes), text_elements: [] });
    else
      items.push({
        type: "text",
        text: `Attached file ${carrier.path} (${carrier.mediaType}, ${carrier.byteLength} bytes)`,
        text_elements: [],
      });
  }
  return items;
}
