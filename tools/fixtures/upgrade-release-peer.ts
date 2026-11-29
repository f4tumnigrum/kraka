import { generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { releaseExecutable } from "../release-archive";
import { readArtifact } from "../package-release";
import { canonicalJson } from "@kraka/protocol";
import { ReleaseSchema } from "../../packages/environment/src/migrations";
import * as v from "valibot";

export async function startUpgradeReleasePeer(input: {
  archive: string;
  version: string;
  executableName: "kraka" | "kraka.exe";
  executableBytes: number;
}) {
  const artifact = await readArtifact(input.archive);
  const executable = releaseExecutable(
    await readFile(artifact.archive),
    input.executableName,
    input.executableBytes,
  );
  const release = v.parse(ReleaseSchema, {
    version: input.version,
    digest: artifact.executableSha256,
    catalog: {
      initial: 1,
      steps: [
        { id: "input-attempts", from: 1, to: 2 },
        { id: "upgrade-fixture-first", from: 2, to: 3 },
        { id: "upgrade-fixture-second", from: 3, to: 4 },
      ],
    },
  });
  const pair = generateKeyPairSync("ed25519");
  const envelope = {
    release,
    signature: sign(null, Buffer.from(canonicalJson(release)), pair.privateKey).toString(
      "base64url",
    ),
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/manifest/" + encodeURIComponent(input.version))
        return Response.json(envelope, { headers: { "Cache-Control": "no-store" } });
      if (path === "/artifact/" + encodeURIComponent(input.version))
        return new Response(executable, { headers: { "Cache-Control": "no-store" } });
      return new Response(null, { status: 404 });
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}/`,
    publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    release,
    executable,
    async close() {
      await server.stop(true);
    },
  };
}
