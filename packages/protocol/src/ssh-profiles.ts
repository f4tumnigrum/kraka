import * as v from "valibot";
import { EnvironmentIdSchema } from "./ids";

export const SshProfileReferenceSchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
);

export const SshHostAliasSchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/),
);

export const SshUserSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/));

const PortSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(65535));

export const SshProfileSchema = v.strictObject({
  reference: SshProfileReferenceSchema,
  environmentId: EnvironmentIdSchema,
  hostAlias: SshHostAliasSchema,
  remotePort: PortSchema,
  user: v.optional(SshUserSchema),
  port: v.optional(PortSchema),
});
export type SshProfile = v.InferOutput<typeof SshProfileSchema>;

export function sshRemoteOrigin(profile: Pick<SshProfile, "remotePort">) {
  return `http://127.0.0.1:${profile.remotePort}`;
}

export const sshProfileSchemas = { SshProfile: SshProfileSchema } as const;
