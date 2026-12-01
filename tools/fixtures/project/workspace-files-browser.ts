import { CommandIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { overwriteBase, workspaceFiles } from "@kraka/client-runtime";
import { connectPage, type FixtureCredentials } from "../browser/page-client";

/** One signed browser session whose every file request goes through the shared client runtime. */
async function connect(input: FixtureCredentials) {
  const client = await connectPage(input);
  const files = workspaceFiles({
    request: (method, payload, commandId) => client.request(method, payload, commandId),
    commandId: () => v.parse(CommandIdSchema, crypto.randomUUID()),
    encode: (text) => new TextEncoder().encode(text),
    async sha256(bytes) {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
      return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    },
  });
  return { files, overwriteBase, close: () => client.close() };
}
export type BrowserFiles = Awaited<ReturnType<typeof connect>>;
Object.assign(globalThis, { S58Client: { connect } });
