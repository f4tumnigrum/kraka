import type { Utf8 } from "./stream-codec";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * The codec the wire functions take, for a host that has the standard text encoder and decoder:
 * a browser, Bun, Node. It is its own entry, @kraka/protocol/utf8, and the main entry does not
 * export it. The main entry is also type checked for the client runtime, without the DOM library
 * and without a runtime's types, and there the two names do not exist.
 */
export const utf8 = {
  encode: (s: string) => encoder.encode(s),
  decode: (b: Uint8Array) => decoder.decode(b),
} satisfies Utf8;
