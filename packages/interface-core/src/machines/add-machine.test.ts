import { expect, test } from "bun:test";
import { type AddDialog, addDialogStart, addDialogStep, readMachineInvite } from "./add-machine";

const remote = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";
const fragment = `#environmentId=${remote}&publicKey=pk&keyVersion=1&inviteId=inv_1`;
const tailnetLink = `https://studio.example-tail.ts.net/${fragment}`;
const desktop = { kind: "desktop" } as const;
const tailnetPage = { kind: "browser", page: "https://laptop.example-tail.ts.net" } as const;

test("an invite link is read into its origin, machine and invite", () => {
  expect(readMachineInvite(` ${tailnetLink} `, desktop)).toEqual({
    kind: "invite",
    invite: {
      origin: "https://studio.example-tail.ts.net",
      environmentId: remote,
      inviteId: "inv_1",
      projectId: null,
    },
  });
});

test("links that cannot be added say why", () => {
  const problem = (link: string, source: Parameters<typeof readMachineInvite>[1] = desktop) => {
    const read = readMachineInvite(link, source);
    return read.kind === "problem" ? read.problem : null;
  };
  expect(problem("not a link")).toBe("malformed");
  expect(problem("https://studio.example-tail.ts.net/")).toBe("malformed");
  expect(problem(`https://x.ts.net/#environmentId=local&publicKey=p&keyVersion=1&inviteId=i`)).toBe(
    "malformed",
  );
  expect(problem(`http://192.168.1.4:7000/${fragment}`)).toBe("notSecure");
  expect(problem(`http://127.0.0.1:7000/${fragment}`)).toBeNull();
  expect(problem(`http://127.0.0.1:7000/${fragment}`, tailnetPage)).toBe("notSecure");
  expect(problem(tailnetLink, { kind: "browser", page: "http://127.0.0.1:4000" })).toBe(
    "pageNotLinkable",
  );
  expect(problem(`https://studio.other-tail.ts.net/${fragment}`, tailnetPage)).toBe("otherNetwork");
  expect(problem(tailnetLink, tailnetPage)).toBeNull();
});

function run(start: AddDialog, ...events: Parameters<typeof addDialogStep>[1][]) {
  let dialog = start;
  const submitted: string[] = [];
  let cancelled = 0;
  for (const event of events) {
    const next = addDialogStep(dialog, event);
    dialog = next.dialog;
    if (next.submit !== null) submitted.push(next.submit);
    if (next.cancel) cancelled += 1;
  }
  return { dialog, submitted, cancelled };
}

test("the dialog goes from the link to the code to the added machine", () => {
  const result = run(
    addDialogStart,
    { kind: "type", link: tailnetLink },
    { kind: "submit", source: desktop, known: ["local"] },
    { kind: "step", step: { kind: "connecting" } },
    { kind: "step", step: { kind: "confirming", code: "482913", label: "studio" } },
  );
  expect(result.submitted).toEqual([tailnetLink]);
  expect(result.dialog).toEqual({
    stage: "confirming",
    link: tailnetLink,
    code: "482913",
    label: "studio",
  });
  expect(
    addDialogStep(result.dialog, {
      kind: "step",
      step: { kind: "added", machine: remote, label: "studio" },
    }).dialog,
  ).toEqual({ stage: "added", machine: remote, label: "studio" });
});

test("a refused link stays in the field with its problem until it is edited", () => {
  const known = run(
    addDialogStart,
    { kind: "type", link: tailnetLink },
    { kind: "submit", source: desktop, known: [remote] },
  );
  expect(known.submitted).toEqual([]);
  expect(known.dialog).toEqual({
    stage: "link",
    link: tailnetLink,
    problem: "known",
    detail: null,
  });
  expect(addDialogStep(known.dialog, { kind: "type", link: "x" }).dialog).toEqual({
    stage: "link",
    link: "x",
    problem: null,
    detail: null,
  });
  expect(run(addDialogStart, { kind: "submit", source: desktop, known: [] }).dialog).toBe(
    addDialogStart,
  );
});

test("a failure or a cancel returns to the link and stale steps are ignored", () => {
  const waiting = run(
    addDialogStart,
    { kind: "type", link: tailnetLink },
    { kind: "submit", source: desktop, known: [] },
    { kind: "step", step: { kind: "confirming", code: "482913", label: null } },
  ).dialog;
  expect(
    addDialogStep(waiting, {
      kind: "step",
      step: { kind: "failed", problem: "declined", detail: null },
    }).dialog,
  ).toEqual({ stage: "link", link: tailnetLink, problem: "declined", detail: null });
  const cancelled = run(waiting, { kind: "back" });
  expect(cancelled.cancelled).toBe(1);
  expect(cancelled.dialog).toEqual({
    stage: "link",
    link: tailnetLink,
    problem: null,
    detail: null,
  });
  expect(
    addDialogStep(cancelled.dialog, {
      kind: "step",
      step: { kind: "added", machine: remote, label: null },
    }).dialog,
  ).toBe(cancelled.dialog);
});
