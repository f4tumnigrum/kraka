import type { AdapterAttachment, AdapterInput } from "@kraka/environment";

type Item =
  | { type: "text"; text: string; text_elements: [] }
  | { type: "localImage"; path: string };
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
