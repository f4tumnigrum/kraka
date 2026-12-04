import { expect, test } from "bun:test";
import {
  type AddDialog,
  addDialogStart,
  addDialogStep,
  codesMatch,
  readMachineInvite,
  readSshDestination,
  sshDestinationText,
} from "./add-machine";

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

test("an SSH destination is a plain host with an optional user and port", () => {
  expect(readSshDestination(" studio ")).toEqual({ user: null, host: "studio", port: null });
  expect(readSshDestination("pi@garden.lan:2222")).toEqual({
    user: "pi",
    host: "garden.lan",
    port: 2222,
  });
  expect(readSshDestination("10.0.0.4")).toEqual({ user: null, host: "10.0.0.4", port: null });
  for (const bad of [
    "",
    "-oProxyCommand=x",
    "a b",
    "host:0",
    "host:70000",
    "user@",
    "@host",
    "host;rm",
    "*.example.com",
    "[::1]:22",
  ])
    expect(readSshDestination(bad)).toBeNull();
  expect(sshDestinationText({ user: "pi", host: "garden.lan", port: 2222 })).toBe(
    "pi@garden.lan:2222",
  );
  expect(sshDestinationText({ user: null, host: "studio", port: null })).toBe("studio");
});

function runSsh(start: AddDialog, ...events: Parameters<typeof addDialogStep>[1][]) {
  let dialog = start;
  const ssh: string[] = [];
  let approved = 0;
  let cancelled = 0;
  for (const event of events) {
    const next = addDialogStep(dialog, event);
    dialog = next.dialog;
    if (next.ssh !== null) ssh.push(next.ssh);
    if (next.approve) approved += 1;
    if (next.cancel) cancelled += 1;
  }
  return { dialog, ssh, approved, cancelled };
}

test("over SSH the dialog shows each step, both codes, and approves only when they match", () => {
  const begun = runSsh(
    addDialogStart,
    { kind: "way", way: "ssh" },
    { kind: "host", host: " pi@garden.lan:2222 " },
    { kind: "submit", source: desktop, known: [] },
    { kind: "step", step: { kind: "preparing", stage: "installing" } },
  );
  expect(begun.ssh).toEqual(["pi@garden.lan:2222"]);
  expect(begun.dialog).toEqual({
    stage: "preparing",
    host: "pi@garden.lan:2222",
    progress: "installing",
  });
  const waiting = runSsh(begun.dialog, {
    kind: "step",
    step: {
      kind: "confirming",
      code: "482913",
      label: null,
      remote: { code: null, approving: false },
    },
  });
  expect(waiting.dialog).toEqual({
    stage: "comparing",
    host: "pi@garden.lan:2222",
    code: "482913",
    remote: null,
    approving: false,
  });
  expect(codesMatch(waiting.dialog)).toBe(false);
  expect(runSsh(waiting.dialog, { kind: "approve" }).approved).toBe(0);
  const differ = runSsh(
    waiting.dialog,
    {
      kind: "step",
      step: {
        kind: "confirming",
        code: "482913",
        label: null,
        remote: { code: "771204", approving: false },
      },
    },
    { kind: "approve" },
  );
  expect(differ.approved).toBe(0);
  expect(codesMatch(differ.dialog)).toBe(false);
  const same = runSsh(
    waiting.dialog,
    {
      kind: "step",
      step: {
        kind: "confirming",
        code: "482913",
        label: null,
        remote: { code: "482913", approving: false },
      },
    },
    { kind: "approve" },
    { kind: "approve" },
  );
  expect(same.approved).toBe(1);
  expect(same.dialog).toMatchObject({ stage: "comparing", approving: true });
  expect(
    addDialogStep(same.dialog, {
      kind: "step",
      step: { kind: "added", machine: remote, label: "garden" },
    }).dialog,
  ).toEqual({ stage: "added", machine: remote, label: "garden" });
});

test("an SSH failure or cancel returns to the host with its problem", () => {
  const started = runSsh(
    addDialogStart,
    { kind: "way", way: "ssh" },
    { kind: "host", host: "garden" },
    { kind: "submit", source: desktop, known: [] },
  ).dialog;
  expect(
    addDialogStep(started, {
      kind: "step",
      step: { kind: "failed", problem: "install", detail: "Linux x86_64" },
    }).dialog,
  ).toEqual({ stage: "ssh", host: "garden", problem: "install", detail: "Linux x86_64" });
  const back = runSsh(started, { kind: "back" });
  expect(back.cancelled).toBe(1);
  expect(back.dialog).toEqual({ stage: "ssh", host: "garden", problem: null, detail: null });
  expect(
    runSsh(
      addDialogStart,
      { kind: "way", way: "ssh" },
      { kind: "host", host: "a b" },
      {
        kind: "submit",
        source: desktop,
        known: [],
      },
    ).dialog,
  ).toEqual({ stage: "ssh", host: "a b", problem: "malformed", detail: null });
  expect(
    runSsh(
      addDialogStart,
      { kind: "way", way: "ssh" },
      { kind: "host", host: "garden" },
      {
        kind: "submit",
        source: tailnetPage,
        known: [],
      },
    ).dialog,
  ).toEqual({ stage: "ssh", host: "garden", problem: "unavailable", detail: null });
  expect(
    runSsh(addDialogStart, { kind: "way", way: "ssh" }, { kind: "way", way: "link" }).dialog,
  ).toEqual(addDialogStart);
});
