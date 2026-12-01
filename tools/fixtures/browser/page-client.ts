import { connectGitClient, type GitClientIdentity } from "@kraka/cli-client/testing";
import { signP256 } from "@kraka/protocol/web-crypto";

// This module is bundled into the pages a browser loads. It may import only what runs there.

/** What a test hands a page so that the page can sign: an identity, its private key and the socket to dial. */
export type FixtureCredentials = Omit<GitClientIdentity, "sign"> & {
  url: string;
  privateKey: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
};
/** One signed session of the page. `onStatus` receives every Git status update the session gets. */
export async function connectPage(
  input: FixtureCredentials,
  onStatus: Parameters<typeof connectGitClient>[2] = () => {},
) {
  const key = await crypto.subtle.importKey(
    "jwk",
    input.privateKey,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  return connectGitClient(input.url, { ...input, sign: (s) => signP256(key, s) }, onStatus);
}
