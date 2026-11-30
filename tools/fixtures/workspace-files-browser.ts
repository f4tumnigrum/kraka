import { connectGitClient, type GitClientIdentity } from "../../packages/cli-client/src/git-client";
import { signP256 } from "@kraka/protocol/web-crypto";
import { CommandIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { overwriteBase, workspaceFiles } from "../../packages/client-runtime/src";

export type FixtureCredentials = Omit<GitClientIdentity, "sign"> & {
  url: string;
  privateKey: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
};
/** One signed browser session whose every file request goes through the shared client runtime. */
async function connect(input: FixtureCredentials) {
  const key = await crypto.subtle.importKey(
    "jwk",
    input.privateKey,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const client = await connectGitClient(
    input.url,
    { ...input, sign: (s) => signP256(key, s) },
    () => {},
  );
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
