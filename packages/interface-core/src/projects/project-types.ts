import type { Separator } from "./host-path";

export type AddBlock = "offline" | "unpaired" | "limited" | "outdated";

export interface ProjectAccess {
  readonly scope: "environment" | "project";
  readonly add: AddBlock | null;
  readonly manage: boolean;
  readonly administer: boolean;
}

export type PlaceKind = "home" | "project" | "projectParent" | "root";

export interface HostPlace {
  readonly kind: PlaceKind;
  readonly path: string;
}

export interface HostPlaces {
  readonly separator: Separator;
  readonly home: string;
  readonly places: readonly HostPlace[];
}

export interface FolderEntry {
  readonly name: string;
  readonly hidden: boolean;
  readonly git: boolean;
  readonly projectId: string | null;
}

export type FolderProblem = "notDirectory" | "unreadable" | "outside" | "private" | "invalid";

export type FolderListing =
  | {
      readonly kind: "listed";
      readonly path: string;
      readonly projectId: string | null;
      readonly entries: readonly FolderEntry[];
    }
  | {
      readonly kind: "missing";
      readonly path: string;
      readonly nearest: string | null;
      readonly remainder: readonly string[];
      readonly creatable: boolean;
    }
  | { readonly kind: "refused"; readonly path: string; readonly problem: FolderProblem };

export interface ProjectRelation {
  readonly kind: "inside" | "contains";
  readonly projectId: string;
  readonly path: string;
}

export interface AddedProject {
  readonly projectId: string;
  readonly existing: boolean;
  readonly created: number;
  readonly relations: readonly ProjectRelation[];
}

export type ForgeProblem =
  | "notLoggedIn"
  | "loginExpired"
  | "toolMissing"
  | "notVisible"
  | "forbidden"
  | "rateLimited"
  | "unreachable"
  | "unsupported"
  | "other";

export type ForgeAccount =
  | { readonly kind: "ready"; readonly login: string }
  | { readonly kind: "unavailable"; readonly problem: ForgeProblem };

export interface RepositorySummary {
  readonly host: string;
  readonly owner: string;
  readonly name: string;
  readonly description: string | null;
  readonly visibility: "public" | "private" | "internal";
  readonly defaultBranch: string | null;
  readonly pushedAt: number | null;
  readonly source: string;
}

export type RepositoryLookup =
  | { readonly kind: "found"; readonly repository: RepositorySummary }
  | { readonly kind: "unavailable"; readonly problem: ForgeProblem };

export type RepositoryList =
  | { readonly kind: "listed"; readonly repositories: readonly RepositorySummary[] }
  | { readonly kind: "unavailable"; readonly problem: ForgeProblem };

export type CreationStage =
  | "queued"
  | "validating"
  | "writing"
  | "cloning"
  | "initializing"
  | "verifying"
  | "registering";

export type CreationFailure =
  | "invalidName"
  | "parentUnavailable"
  | "destinationOccupied"
  | "existingFile"
  | "writeFailed"
  | "sourceUnavailable"
  | "unsupportedSource"
  | "authenticationRequired"
  | "authenticationFailed"
  | "repositoryNotFound"
  | "hostUnreachable"
  | "gitFailed"
  | "outsideBoundary"
  | "addingDisabled"
  | "operationLimit"
  | "interrupted"
  | "other";

export type CreationState =
  | {
      readonly kind: "running";
      readonly stage: CreationStage;
      readonly phase: string | null;
      readonly percent: number | null;
    }
  | { readonly kind: "done"; readonly projectId: string }
  | { readonly kind: "failed"; readonly stage: CreationStage; readonly reason: CreationFailure }
  | { readonly kind: "cancelled" };

export interface Creation {
  readonly id: string;
  readonly kind: "clone" | "create";
  readonly name: string;
  readonly source: string | null;
  readonly destination: string;
  readonly state: CreationState;
}
