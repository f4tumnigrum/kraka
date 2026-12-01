import * as v from "valibot";
import { GitObjectIdSchema } from "@kraka/protocol";
import type { DirectoryLease } from "../checkpoint/directory-lease";

export async function readText(lease: Pick<DirectoryLease, "git">, ...args: string[]) {
  const result = await lease.git(args);
  if (result.exitCode !== 0) throw Error("branch.observation", { cause: args[0] });
  return result.stdout.toString().replace(/\r?\n$/, "");
}

export function oid(value: string) {
  const parsed = v.safeParse(GitObjectIdSchema, value.trim());
  return parsed.success ? parsed.output : null;
}

export async function head(lease: Pick<DirectoryLease, "git">) {
  const result = await lease.git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (result.exitCode === 1) return null;
  if (result.exitCode !== 0) throw Error("branch.observation", { cause: "HEAD" });
  const value = oid(result.stdout.toString());
  if (!value) throw Error("branch.observation", { cause: "HEAD oid" });
  return value;
}

export async function symbolicHead(lease: Pick<DirectoryLease, "git">) {
  const result = await lease.git(["symbolic-ref", "--quiet", "HEAD"]);
  if (result.exitCode === 1) return null;
  if (result.exitCode !== 0) throw Error("branch.observation", { cause: "symbolic HEAD" });
  return result.stdout.toString().trim();
}

export async function validateRef(lease: Pick<DirectoryLease, "git">, name: string) {
  if (!name || name.includes("\0")) return null;
  const result = await lease.git(["check-ref-format", "--branch", name]);
  return result.exitCode === 0 && result.stdout.toString().replace(/\r?\n$/, "") === name
    ? name
    : null;
}
