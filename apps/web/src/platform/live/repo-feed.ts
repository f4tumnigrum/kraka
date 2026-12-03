import { type RepoState, type ThreadFacts, emptyRepo } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { Readable, ThreadSession } from "../contract";
import type { EnvironmentLink } from "./link";
import { notConnected } from "./refusals";

export type RepoMember =
  | "repo"
  | "changes"
  | "branches"
  | "createBranch"
  | "checkoutBranch"
  | "pullBranch"
  | "publish"
  | "linkPull"
  | "unlinkPull"
  | "watchPull"
  | "checkLog";

export type RepoSession = Pick<ThreadSession, RepoMember> & { readonly close: () => void };

export function repoSession(
  _link: EnvironmentLink,
  _threadId: string,
  _facts: Readable<ThreadFacts | null>,
): RepoSession {
  return {
    repo: new Store<RepoState>(emptyRepo),
    changes: notConnected,
    branches: notConnected,
    createBranch: notConnected,
    checkoutBranch: notConnected,
    pullBranch: notConnected,
    publish: notConnected,
    linkPull: notConnected,
    unlinkPull: notConnected,
    watchPull: notConnected,
    checkLog: notConnected,
    close: () => undefined,
  };
}
