import {
  deviceTiers,
  type Conversation,
  type Device,
  type DeviceTier,
  type Environment,
  type Project,
  type Workspace,
} from "./environment";

export const scratchGroup = "scratch";

export const rowStates = [
  "approval",
  "question",
  "stopping",
  "running",
  "waiting_agents",
  "unbound",
  "interrupted",
  "failed",
  "held",
  "done",
] as const;
export const signals = ["error", "asks", "busy"] as const;

export type RowState = (typeof rowStates)[number];
export type Signal = (typeof signals)[number];

const signalByState: Readonly<Record<RowState, Signal>> = {
  approval: "asks",
  question: "asks",
  unbound: "asks",
  interrupted: "asks",
  held: "asks",
  done: "asks",
  failed: "error",
  stopping: "busy",
  running: "busy",
  waiting_agents: "busy",
};

export function rowState(conversation: Conversation): RowState | null {
  switch (conversation.status) {
    case "waiting_user":
      return conversation.pending.approvals > 0 ? "approval" : "question";
    case "idle":
      return conversation.unread ? "done" : null;
    case "stopping":
    case "running":
    case "waiting_agents":
    case "unbound":
    case "interrupted":
    case "failed":
    case "held":
      return conversation.status;
  }
}

export function signalOf(state: RowState | null, marks: readonly Mark[]): Signal | null {
  if (marks.some((mark) => graveMark(mark.kind))) {
    return "error";
  }
  return state === null ? null : signalByState[state];
}

export function blockedOf(state: RowState | null, marks: readonly Mark[]): boolean {
  return state !== "failed" && signalOf(state, marks) === "error";
}

export function foremost(present: readonly (Signal | null)[]): Signal | null {
  return signals.find((signal) => present.includes(signal)) ?? null;
}

export function lastSegment(root: string): string {
  return (
    root
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ?? root
  );
}

export function projectName(project: Project, workspaces: ReadonlyMap<string, Workspace>): string {
  if (project.label !== undefined && project.label !== "") {
    return project.label;
  }
  const primary = workspaces.get(project.primary_workspace_id);
  return primary === undefined ? project.project_id : lastSegment(primary.root);
}

export type PlaceRole = "primary" | "worktree" | "dir";

export interface Place {
  readonly role: PlaceRole;
  readonly name: string;
  readonly branch: string | null;
  readonly root: string;
  readonly dirty: number;
  readonly shared: boolean;
  readonly cleaned: boolean;
  readonly unconfirmed: boolean;
  readonly missing: boolean;
}

export function placeOf(workspace: Workspace): Place {
  return {
    role: workspace.kind === "git" ? "primary" : workspace.kind === "worktree" ? "worktree" : "dir",
    name: workspace.label ?? lastSegment(workspace.root),
    branch: workspace.git?.branch ?? null,
    root: workspace.root,
    dirty: workspace.git?.dirty ?? 0,
    shared: workspace.conversations > 1,
    cleaned: workspace.state === "cleaned",
    unconfirmed: workspace.trust !== "trusted",
    missing: workspace.root_missing === true,
  };
}

export const markKinds = [
  "archived",
  "imported",
  "frozen",
  "damaged",
  "missing",
  "cleaned",
  "unconfirmed",
  "policy_unavailable",
  "full_access",
  "gate",
  "unguarded",
  "queued",
  "jobs",
  "agents",
  "timers",
] as const;

export type MarkKind = (typeof markKinds)[number];

export interface Mark {
  readonly kind: MarkKind;
  readonly count: number;
}

export function marksOf(conversation: Conversation, place: Place | null): readonly Mark[] {
  const present: Readonly<Record<MarkKind, number>> = {
    archived: conversation.archived ? 1 : 0,
    imported: conversation.imported === true ? 1 : 0,
    frozen: conversation.log_status === "frozen" && conversation.imported !== true ? 1 : 0,
    damaged: conversation.log_status === "damaged" ? 1 : 0,
    missing: place?.missing === true ? 1 : 0,
    cleaned: place?.cleaned === true ? 1 : 0,
    unconfirmed: place?.unconfirmed === true ? 1 : 0,
    policy_unavailable: conversation.policy?.unavailable === true ? 1 : 0,
    full_access: conversation.policy?.preset === "full_access" ? 1 : 0,
    gate:
      conversation.assurance === "gate" && conversation.policy?.preset !== "full_access" ? 1 : 0,
    unguarded:
      conversation.assurance === "none" && conversation.policy?.preset !== "full_access" ? 1 : 0,
    queued: conversation.queued,
    jobs: conversation.jobs_running,
    agents: conversation.agents_open,
    timers: conversation.timers_pending ?? 0,
  };
  return markKinds
    .filter((kind) => present[kind] > 0)
    .map((kind) => ({ kind, count: present[kind] }));
}

const graveKinds: ReadonlySet<MarkKind> = new Set(["damaged", "missing", "policy_unavailable"]);

export function graveMark(kind: MarkKind): boolean {
  return graveKinds.has(kind);
}

export interface Entry {
  readonly conversation: Conversation;
  readonly state: RowState | null;
  readonly signal: Signal | null;
  readonly blocked: boolean;
  readonly project: string | null;
  readonly place: Place | null;
  readonly marks: readonly Mark[];
}

export interface Group {
  readonly key: string;
  readonly project: Project | null;
  readonly scratch: boolean;
  readonly name: string | null;
  readonly entries: readonly Entry[];
  readonly signal: Signal | null;
}

export interface Listing {
  readonly pinned: readonly Entry[];
  readonly groups: readonly Group[];
  readonly order: readonly string[];
  readonly shown: number;
}

export interface ListFilter {
  readonly archived: boolean;
  readonly query: string;
}

function byId<T>(rows: readonly T[], id: (row: T) => string): ReadonlyMap<string, T> {
  return new Map(rows.map((row) => [id(row), row]));
}

function keyOf(conversation: Conversation, projects: ReadonlyMap<string, Project>): string {
  return projects.get(conversation.project_id)?.scratch === true
    ? scratchGroup
    : conversation.project_id;
}

function newestFirst(first: Conversation, second: Conversation): number {
  return second.ord - first.ord || first.conv_id.localeCompare(second.conv_id);
}

export function termsOf(query: string): readonly string[] {
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "");
}

export function matches(
  conversation: Conversation,
  project: string | null,
  terms: readonly string[],
): boolean {
  if (terms.length === 0) {
    return true;
  }
  const text = [conversation.title ?? "", ...conversation.tags, project ?? ""]
    .join("\n")
    .toLocaleLowerCase();
  return terms.every((term) => text.includes(term));
}

export function arrangeGroups(
  previous: readonly string[],
  environment: Environment,
): readonly string[] {
  const projects = byId(environment.projects, (project) => project.project_id);
  const workspaces = byId(environment.workspaces, (workspace) => workspace.workspace_id);
  const latest = new Map<string, number>();
  for (const conversation of environment.conversations) {
    const key = keyOf(conversation, projects);
    latest.set(key, Math.max(latest.get(key) ?? Number.NEGATIVE_INFINITY, conversation.ord));
  }
  const keys = new Set(latest.keys());
  for (const project of environment.projects) {
    if (project.scratch !== true) {
      keys.add(project.project_id);
    }
  }
  const scratch = keys.delete(scratchGroup);
  const kept = previous.filter((key) => keys.has(key));
  const known = new Set(kept);
  const nameOf = (key: string): string => {
    const project = projects.get(key);
    return project === undefined ? key : projectName(project, workspaces);
  };
  const fresh = [...keys]
    .filter((key) => !known.has(key))
    .sort((first, second) => {
      const [a, b] = [latest.get(first), latest.get(second)];
      if (a !== undefined && b !== undefined) {
        return b - a || first.localeCompare(second);
      }
      if (a === undefined && b === undefined) {
        return nameOf(first).localeCompare(nameOf(second)) || first.localeCompare(second);
      }
      return a === undefined ? 1 : -1;
    });
  const next = [...fresh, ...kept, ...(scratch ? [scratchGroup] : [])];
  return next.length === previous.length && next.every((key, index) => key === previous[index])
    ? previous
    : next;
}

export function listConversations(
  environment: Environment,
  filter: ListFilter,
  previous: readonly string[],
): Listing {
  const projects = byId(environment.projects, (project) => project.project_id);
  const workspaces = byId(environment.workspaces, (workspace) => workspace.workspace_id);
  const terms = termsOf(filter.query);
  const nameOf = (conversation: Conversation): string | null => {
    const project = projects.get(conversation.project_id);
    return project === undefined || project.scratch === true
      ? null
      : projectName(project, workspaces);
  };
  const entryOf = (conversation: Conversation): Entry => {
    const workspace = workspaces.get(conversation.workspace_id);
    const place = workspace === undefined ? null : placeOf(workspace);
    const state = rowState(conversation);
    const marks = marksOf(conversation, place);
    return {
      conversation,
      state,
      signal: signalOf(state, marks),
      blocked: blockedOf(state, marks),
      project: nameOf(conversation),
      place,
      marks,
    };
  };
  const visible = environment.conversations
    .filter((conversation) => filter.archived || !conversation.archived)
    .filter((conversation) => matches(conversation, nameOf(conversation), terms))
    .sort(newestFirst);
  const grouped = new Map<string, Conversation[]>();
  for (const conversation of visible) {
    if (!conversation.pinned) {
      const key = keyOf(conversation, projects);
      grouped.set(key, [...(grouped.get(key) ?? []), conversation]);
    }
  }
  const order = arrangeGroups(previous, environment);
  const groups = order.flatMap((key): Group[] => {
    const members = grouped.get(key) ?? [];
    if (members.length === 0 && (terms.length > 0 || key === scratchGroup || !projects.has(key))) {
      return [];
    }
    const project = projects.get(key) ?? null;
    const entries = members.map(entryOf);
    return [
      {
        key,
        project,
        scratch: key === scratchGroup,
        name:
          key === scratchGroup ? null : project === null ? key : projectName(project, workspaces),
        entries,
        signal: foremost(entries.map((entry) => entry.signal)),
      },
    ];
  });
  return {
    pinned: visible.filter((conversation) => conversation.pinned).map(entryOf),
    groups,
    order,
    shown: visible.length,
  };
}

export function groupOf(conversation: Conversation, environment: Environment): string {
  return keyOf(
    conversation,
    byId(environment.projects, (project) => project.project_id),
  );
}

export function shownEntries(
  listing: Listing,
  collapsed: ReadonlySet<string>,
  searching: boolean,
): readonly Entry[] {
  return [
    ...listing.pinned,
    ...listing.groups.flatMap((group) =>
      searching || !collapsed.has(group.key) ? group.entries : [],
    ),
  ];
}

export function stepFrom(
  entries: readonly Entry[],
  selected: string | null,
  by: 1 | -1,
): Entry | null {
  const count = entries.length;
  if (count === 0) {
    return null;
  }
  const at = entries.findIndex((entry) => entry.conversation.conv_id === selected);
  const index = at === -1 ? (by === 1 ? 0 : count - 1) : (at + by + count) % count;
  return entries[index] ?? null;
}

export function waiting(entry: Entry): boolean {
  return entry.signal === "asks" || entry.signal === "error";
}

export function waitingAfter(listing: Listing, selected: string | null): Entry | null {
  const entries = [...listing.pinned, ...listing.groups.flatMap((group) => group.entries)];
  const at = entries.findIndex((entry) => entry.conversation.conv_id === selected);
  for (let offset = 1; offset <= entries.length; offset += 1) {
    const entry = entries[(at + offset + entries.length) % entries.length];
    if (entry !== undefined && waiting(entry) && entry.conversation.conv_id !== selected) {
      return entry;
    }
  }
  return null;
}

export function wantsAttention(environment: Environment, selected: string | null): boolean {
  return (
    waitingAfter(listConversations(environment, { archived: false, query: "" }, []), selected) !==
    null
  );
}

export const reasons = ["offline", "need_restricted", "need_full", "has_conversations"] as const;

export type Reason = (typeof reasons)[number];

export function gate(environment: Environment, tier: DeviceTier): Reason | null {
  if (environment.link !== "connected" || environment.session === null) {
    return "offline";
  }
  if (deviceTiers.indexOf(environment.session.effective_tier) >= deviceTiers.indexOf(tier)) {
    return null;
  }
  return tier === "full" ? "need_full" : "need_restricted";
}

export function draftGate(environment: Environment): Reason | null {
  return environment.session?.effective_tier === "read_only" ? "need_restricted" : null;
}

export interface Offer<A extends string> {
  readonly action: A;
  readonly reason: Reason | null;
}

export type ConversationAction =
  | "rename"
  | "pin"
  | "unpin"
  | "read"
  | "archive"
  | "unarchive"
  | "convert"
  | "copy_id"
  | "remove";

export function conversationMenu(
  conversation: Conversation,
  environment: Environment,
): readonly Offer<ConversationAction>[] {
  const meta = gate(environment, "restricted");
  const scratch =
    environment.projects.find((project) => project.project_id === conversation.project_id)
      ?.scratch === true;
  const offers: (Offer<ConversationAction> | null)[] = [
    { action: "rename", reason: meta },
    { action: conversation.pinned ? "unpin" : "pin", reason: meta },
    conversation.unread && conversation.unread_seq !== undefined
      ? { action: "read", reason: meta }
      : null,
    { action: conversation.archived ? "unarchive" : "archive", reason: meta },
    scratch ? { action: "convert", reason: meta } : null,
    { action: "copy_id", reason: null },
    { action: "remove", reason: gate(environment, "full") },
  ];
  return offers.filter((offer) => offer !== null);
}

export type ProjectAction = "new" | "rename" | "copy_path" | "copy_id" | "remove";

export function projectMenu(
  group: Group,
  environment: Environment,
): readonly Offer<ProjectAction>[] {
  const project = group.project;
  if (project === null) {
    return [{ action: "new", reason: draftGate(environment) }];
  }
  const inUse = environment.conversations.some(
    (conversation) => conversation.project_id === project.project_id,
  );
  const rooted = environment.workspaces.some(
    (workspace) => workspace.workspace_id === project.primary_workspace_id,
  );
  const offers: (Offer<ProjectAction> | null)[] = [
    { action: "new", reason: draftGate(environment) },
    { action: "rename", reason: gate(environment, "restricted") },
    rooted ? { action: "copy_path", reason: null } : null,
    { action: "copy_id", reason: null },
    { action: "remove", reason: gate(environment, "full") ?? (inUse ? "has_conversations" : null) },
  ];
  return offers.filter((offer) => offer !== null);
}

export type ListAction = "new" | "add_project";

export function listMenu(environment: Environment): readonly Offer<ListAction>[] {
  return [
    { action: "new", reason: draftGate(environment) },
    { action: "add_project", reason: gate(environment, "full") },
  ];
}

export function removalInterrupts(conversation: Conversation): boolean {
  return conversation.running_turn !== undefined;
}

export const removalNotes = ["running", "retained", "scratch", "worktree"] as const;

export type RemovalNote = (typeof removalNotes)[number];

export function removalNotesOf(
  conversation: Conversation,
  environment: Environment,
): readonly RemovalNote[] {
  const project = environment.projects.find(
    (known) => known.project_id === conversation.project_id,
  );
  const workspace = environment.workspaces.find(
    (known) => known.workspace_id === conversation.workspace_id,
  );
  const last = workspace !== undefined && workspace.conversations <= 1;
  const present: Readonly<Record<RemovalNote, boolean>> = {
    running: removalInterrupts(conversation),
    retained: conversation.fork_dependents > 0,
    scratch: project?.scratch === true && last,
    worktree: workspace?.kind === "worktree" && workspace.managed && last,
  };
  return removalNotes.filter((note) => present[note]);
}

export type Elapsed =
  | { readonly unit: "now" }
  | { readonly unit: "minutes" | "hours" | "days"; readonly value: number }
  | { readonly unit: "date" };

export function elapsed(now: number, then: number): Elapsed {
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) {
    return { unit: "now" };
  }
  if (minutes < 60) {
    return { unit: "minutes", value: minutes };
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return { unit: "hours", value: hours };
  }
  const days = Math.floor(hours / 24);
  return days < 7 ? { unit: "days", value: days } : { unit: "date" };
}

export const standings = [
  "offline",
  "connecting",
  "reconnecting",
  "serving",
  "draining",
  "safe_mode",
  "stopping",
] as const;

export type Standing = (typeof standings)[number];

export function standingOf(environment: Environment): Standing {
  return environment.link === "connected"
    ? (environment.daemon?.state ?? "serving")
    : environment.link;
}

export type Notice =
  | {
      readonly kind:
        | "safe_mode"
        | "draining"
        | "prev_crash"
        | "staged"
        | "probation"
        | "rolled_back";
    }
  | { readonly kind: "device"; readonly device: Device };

export function standingNotices(environment: Environment): readonly Notice[] {
  const daemon = environment.link === "connected" ? environment.daemon : null;
  const upgrade = daemon?.upgrade.state;
  const notices: (Notice | null)[] = [
    daemon?.state === "safe_mode" ? { kind: "safe_mode" } : null,
    daemon?.state === "draining" ? { kind: "draining" } : null,
    ...environment.devices
      .filter(
        (device) =>
          device.state === "active" && device.acknowledged === false && device.origin !== "paired",
      )
      .map((device): Notice => ({ kind: "device", device })),
    upgrade === "rolled_back" ? { kind: "rolled_back" } : null,
    daemon?.prev_exit === "crash" || daemon?.prev_exit === "killed" ? { kind: "prev_crash" } : null,
    upgrade === "staged" || upgrade === "probation" ? { kind: upgrade } : null,
  ];
  return notices.filter((notice) => notice !== null);
}

export function pressing(notice: Notice): boolean {
  return notice.kind === "safe_mode" || notice.kind === "device" || notice.kind === "rolled_back";
}
