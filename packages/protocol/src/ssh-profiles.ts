import * as v from "valibot";
import { EnvironmentIdSchema } from "./ids";

/** A stable device-local name. The route row stores only this reference. */
export const SshProfileReferenceSchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
);

/**
 * A host alias from the user's SSH configuration. It is passed as one argument after `--`,
 * so it carries no option, user, port, path or whitespace.
 */
export const SshHostAliasSchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/),
);

/** Desktop-local. Login material stays in the system SSH configuration and key agent. */
export const SshProfileSchema = v.strictObject({
  reference: SshProfileReferenceSchema,
  environmentId: EnvironmentIdSchema,
  hostAlias: SshHostAliasSchema,
  remotePort: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(65535)),
});
export type SshProfile = v.InferOutput<typeof SshProfileSchema>;

/** The saved route origin is the remote daemon's own loopback listener. */
export function sshRemoteOrigin(profile: Pick<SshProfile, "remotePort">) {
  return `http://127.0.0.1:${profile.remotePort}`;
}

export const sshProfileSchemas = { SshProfile: SshProfileSchema } as const;
