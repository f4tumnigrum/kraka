import { loopbackOrigin } from "../devices/devices";
import { isMachineId } from "./machines";

export const addProblems = [
  "malformed",
  "notSecure",
  "pageNotLinkable",
  "otherNetwork",
  "known",
  "unreachable",
  "mismatch",
  "expired",
  "declined",
  "outdated",
  "unavailable",
  "hostKey",
  "hostKeyChanged",
  "login",
  "install",
  "ssh",
  "other",
] as const;

export type AddProblem = (typeof addProblems)[number];

export type AddSource =
  | { readonly kind: "desktop" }
  | { readonly kind: "browser"; readonly page: string };

export interface MachineInvite {
  readonly origin: string;
  readonly environmentId: string;
  readonly inviteId: string;
  readonly projectId: string | null;
}

export type InviteReading =
  | { readonly kind: "invite"; readonly invite: MachineInvite }
  | { readonly kind: "problem"; readonly problem: AddProblem };

const tailnetSuffix = ".ts.net";

function tailnetOf(host: string): string | null {
  if (!host.endsWith(tailnetSuffix)) return null;
  const at = host.indexOf(".");
  return at < 0 ? null : host.slice(at + 1);
}

export function readMachineInvite(link: string, source: AddSource): InviteReading {
  const problem = (found: AddProblem): InviteReading => ({ kind: "problem", problem: found });
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return problem("malformed");
  }
  const params = new URLSearchParams(url.hash.replace(/^#/, ""));
  const environmentId = params.get("environmentId");
  const inviteId = params.get("inviteId");
  if (
    environmentId === null ||
    inviteId === null ||
    inviteId === "" ||
    params.get("publicKey") === null ||
    params.get("keyVersion") === null ||
    (url.protocol !== "https:" && url.protocol !== "http:")
  )
    return problem("malformed");
  if (!isMachineId(environmentId)) return problem("malformed");
  if (url.protocol === "http:" && !(source.kind === "desktop" && loopbackOrigin(url.origin)))
    return problem("notSecure");
  if (source.kind === "browser") {
    let page: URL;
    try {
      page = new URL(source.page);
    } catch {
      return problem("pageNotLinkable");
    }
    if (page.protocol !== "https:") return problem("pageNotLinkable");
    const tailnet = tailnetOf(page.hostname);
    if (tailnet !== null && !url.hostname.endsWith(`.${tailnet}`)) return problem("otherNetwork");
  }
  const projectId = params.get("projectId");
  return {
    kind: "invite",
    invite: {
      origin: url.origin,
      environmentId,
      inviteId,
      projectId: projectId === null || projectId === "" ? null : projectId,
    },
  };
}

export const sshStages = ["checking", "installing", "starting", "inviting", "forwarding"] as const;

export type SshStage = (typeof sshStages)[number];

export interface RemoteCode {
  readonly code: string | null;
  readonly approving: boolean;
}

export type AddStep =
  | { readonly kind: "idle" }
  | { readonly kind: "connecting" }
  | { readonly kind: "preparing"; readonly stage: SshStage }
  | {
      readonly kind: "confirming";
      readonly code: string;
      readonly label: string | null;
      readonly remote?: RemoteCode | undefined;
    }
  | { readonly kind: "added"; readonly machine: string; readonly label: string | null }
  | { readonly kind: "failed"; readonly problem: AddProblem; readonly detail: string | null };

export type AddWay = "link" | "ssh";

export type AddDialog =
  | {
      readonly stage: "link";
      readonly link: string;
      readonly problem: AddProblem | null;
      readonly detail: string | null;
    }
  | {
      readonly stage: "ssh";
      readonly host: string;
      readonly problem: AddProblem | null;
      readonly detail: string | null;
    }
  | { readonly stage: "connecting"; readonly link: string }
  | {
      readonly stage: "preparing";
      readonly host: string;
      readonly progress: SshStage | "connecting" | null;
    }
  | {
      readonly stage: "confirming";
      readonly link: string;
      readonly code: string;
      readonly label: string | null;
    }
  | {
      readonly stage: "comparing";
      readonly host: string;
      readonly code: string;
      readonly remote: string | null;
      readonly approving: boolean;
    }
  | { readonly stage: "added"; readonly machine: string; readonly label: string | null };

export type AddEvent =
  | { readonly kind: "type"; readonly link: string }
  | { readonly kind: "host"; readonly host: string }
  | { readonly kind: "way"; readonly way: AddWay }
  | {
      readonly kind: "submit";
      readonly source: AddSource;
      readonly known: readonly string[];
    }
  | { readonly kind: "step"; readonly step: AddStep }
  | { readonly kind: "approve" }
  | { readonly kind: "back" };

export interface AddTransition {
  readonly dialog: AddDialog;
  readonly submit: string | null;
  readonly ssh: string | null;
  readonly approve: boolean;
  readonly cancel: boolean;
}

export interface SshDestination {
  readonly user: string | null;
  readonly host: string;
  readonly port: number | null;
}

const destinationPattern =
  /^(?:([A-Za-z0-9_][A-Za-z0-9._-]{0,63})@)?([A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?)(?::([0-9]{1,5}))?$/;

export function readSshDestination(text: string): SshDestination | null {
  const found = destinationPattern.exec(text.trim());
  if (found === null) return null;
  const [, user, host, port] = found;
  if (host === undefined) return null;
  const number = port === undefined ? null : Number(port);
  if (number !== null && (number < 1 || number > 65535)) return null;
  return { user: user ?? null, host, port: number };
}

export function sshDestinationText(destination: SshDestination): string {
  const user = destination.user === null ? "" : `${destination.user}@`;
  const port = destination.port === null ? "" : `:${String(destination.port)}`;
  return `${user}${destination.host}${port}`;
}

export function codesMatch(dialog: AddDialog): boolean {
  return dialog.stage === "comparing" && dialog.remote !== null && dialog.remote === dialog.code;
}

export const addDialogStart: AddDialog = { stage: "link", link: "", problem: null, detail: null };

function linkOf(dialog: AddDialog): string {
  return dialog.stage === "link" || dialog.stage === "connecting" || dialog.stage === "confirming"
    ? dialog.link
    : "";
}

export function addDialogStep(dialog: AddDialog, event: AddEvent): AddTransition {
  const stay: AddTransition = { dialog, submit: null, ssh: null, approve: false, cancel: false };
  const to = (next: AddDialog): AddTransition => ({ ...stay, dialog: next });
  switch (event.kind) {
    case "type":
      return dialog.stage === "link"
        ? to({ stage: "link", link: event.link, problem: null, detail: null })
        : stay;
    case "host":
      return dialog.stage === "ssh"
        ? to({ stage: "ssh", host: event.host, problem: null, detail: null })
        : stay;
    case "way":
      if (dialog.stage === "link" && event.way === "ssh")
        return to({ stage: "ssh", host: "", problem: null, detail: null });
      if (dialog.stage === "ssh" && event.way === "link")
        return to({ stage: "link", link: "", problem: null, detail: null });
      return stay;
    case "submit": {
      if (dialog.stage === "ssh") {
        const typed = dialog.host.trim();
        if (typed === "") return stay;
        if (event.source.kind !== "desktop")
          return to({ ...dialog, problem: "unavailable", detail: null });
        const destination = readSshDestination(typed);
        if (destination === null) return to({ ...dialog, problem: "malformed", detail: null });
        const text = sshDestinationText(destination);
        return { ...stay, dialog: { stage: "preparing", host: text, progress: null }, ssh: text };
      }
      if (dialog.stage !== "link") return stay;
      const link = dialog.link.trim();
      if (link === "") return stay;
      const read = readMachineInvite(link, event.source);
      if (read.kind === "problem")
        return to({ stage: "link", link: dialog.link, problem: read.problem, detail: null });
      if (event.known.includes(read.invite.environmentId))
        return to({ stage: "link", link: dialog.link, problem: "known", detail: null });
      return { ...stay, dialog: { stage: "connecting", link }, submit: link };
    }
    case "approve":
      if (dialog.stage !== "comparing" || dialog.approving || !codesMatch(dialog)) return stay;
      return { ...stay, dialog: { ...dialog, approving: true }, approve: true };
    case "back":
      if (dialog.stage === "connecting" || dialog.stage === "confirming")
        return {
          ...stay,
          dialog: { stage: "link", link: dialog.link, problem: null, detail: null },
          cancel: true,
        };
      if (dialog.stage === "preparing" || dialog.stage === "comparing")
        return {
          ...stay,
          dialog: { stage: "ssh", host: dialog.host, problem: null, detail: null },
          cancel: true,
        };
      return stay;
    case "step": {
      const { step } = event;
      if (dialog.stage === "preparing" || dialog.stage === "comparing") {
        const at = dialog.host;
        switch (step.kind) {
          case "idle":
            return stay;
          case "connecting":
            return dialog.stage === "preparing"
              ? to({ stage: "preparing", host: at, progress: "connecting" })
              : stay;
          case "preparing":
            return dialog.stage === "preparing"
              ? to({ stage: "preparing", host: at, progress: step.stage })
              : stay;
          case "confirming":
            return to({
              stage: "comparing",
              host: at,
              code: step.code,
              remote: step.remote?.code ?? null,
              approving:
                (step.remote?.approving ?? false) ||
                (dialog.stage === "comparing" && dialog.approving),
            });
          case "added":
            return to({ stage: "added", machine: step.machine, label: step.label });
          case "failed":
            return to({ stage: "ssh", host: at, problem: step.problem, detail: step.detail });
        }
      }
      if (dialog.stage !== "connecting" && dialog.stage !== "confirming") return stay;
      switch (step.kind) {
        case "idle":
        case "connecting":
        case "preparing":
          return stay;
        case "confirming":
          return to({ stage: "confirming", link: dialog.link, code: step.code, label: step.label });
        case "added":
          return to({ stage: "added", machine: step.machine, label: step.label });
        case "failed":
          return to({
            stage: "link",
            link: linkOf(dialog),
            problem: step.problem,
            detail: step.detail,
          });
      }
    }
  }
}
