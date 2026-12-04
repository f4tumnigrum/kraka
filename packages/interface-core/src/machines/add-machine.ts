import { loopbackOrigin } from "../devices/devices";
import { isMachineId } from "./machines";

export const addProblems = [
  "malformed",
  "notSecure",
  "pageNotLinkable",
  "otherNetwork",
  "known",
  "unreachable",
  "expired",
  "declined",
  "outdated",
  "mismatch",
  "unavailable",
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

export type AddStep =
  | { readonly kind: "idle" }
  | { readonly kind: "connecting" }
  | { readonly kind: "confirming"; readonly code: string; readonly label: string | null }
  | { readonly kind: "added"; readonly machine: string; readonly label: string | null }
  | { readonly kind: "failed"; readonly problem: AddProblem; readonly detail: string | null };

export type AddDialog =
  | {
      readonly stage: "link";
      readonly link: string;
      readonly problem: AddProblem | null;
      readonly detail: string | null;
    }
  | { readonly stage: "connecting"; readonly link: string }
  | {
      readonly stage: "confirming";
      readonly link: string;
      readonly code: string;
      readonly label: string | null;
    }
  | { readonly stage: "added"; readonly machine: string; readonly label: string | null };

export type AddEvent =
  | { readonly kind: "type"; readonly link: string }
  | {
      readonly kind: "submit";
      readonly source: AddSource;
      readonly known: readonly string[];
    }
  | { readonly kind: "step"; readonly step: AddStep }
  | { readonly kind: "back" };

export interface AddTransition {
  readonly dialog: AddDialog;
  readonly submit: string | null;
  readonly cancel: boolean;
}

export const addDialogStart: AddDialog = { stage: "link", link: "", problem: null, detail: null };

function linkOf(dialog: AddDialog): string {
  return dialog.stage === "added" ? "" : dialog.link;
}

export function addDialogStep(dialog: AddDialog, event: AddEvent): AddTransition {
  const stay: AddTransition = { dialog, submit: null, cancel: false };
  const to = (next: AddDialog): AddTransition => ({ dialog: next, submit: null, cancel: false });
  switch (event.kind) {
    case "type":
      return dialog.stage === "link"
        ? to({ stage: "link", link: event.link, problem: null, detail: null })
        : stay;
    case "submit": {
      if (dialog.stage !== "link") return stay;
      const link = dialog.link.trim();
      if (link === "") return stay;
      const read = readMachineInvite(link, event.source);
      if (read.kind === "problem")
        return to({ stage: "link", link: dialog.link, problem: read.problem, detail: null });
      if (event.known.includes(read.invite.environmentId))
        return to({ stage: "link", link: dialog.link, problem: "known", detail: null });
      return { dialog: { stage: "connecting", link }, submit: link, cancel: false };
    }
    case "back":
      return dialog.stage === "connecting" || dialog.stage === "confirming"
        ? {
            dialog: { stage: "link", link: dialog.link, problem: null, detail: null },
            submit: null,
            cancel: true,
          }
        : stay;
    case "step": {
      if (dialog.stage !== "connecting" && dialog.stage !== "confirming") return stay;
      const { step } = event;
      switch (step.kind) {
        case "idle":
        case "connecting":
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
