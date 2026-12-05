import { connectGitClient, type GitClientIdentity } from "@kraka/cli-client/testing";
import { signP256 } from "@kraka/protocol/web-crypto";

export type FixtureCredentials = Omit<GitClientIdentity, "sign"> & {
  url: string;
  privateKey: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
};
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
