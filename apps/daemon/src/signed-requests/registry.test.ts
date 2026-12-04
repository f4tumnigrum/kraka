import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_SECRET_METHOD, REQUEST_METHODS } from "@kraka/protocol";
import { plain } from "./context";
import { offers, registered, sharedMethods } from "./registry";

function declaring(trait: keyof typeof plain) {
  return [...registered]
    .filter(([, route]) => route.declared[trait] !== plain[trait])
    .map(([method]) => method);
}

test("the registry holds 203 methods, and these are the ones that are not plain", () => {
  expect(registered.size).toBe(203);
  expect(declaring("needs")).toEqual([
    "attachment.upload",
    "attachment.status",
    "attachment.release",
    "attachment.download",
    "input.send",
    "thread.start",
    "todo.answer",
  ]);
  expect(declaring("executorChannel")).toEqual([
    "executor.addable",
    "executor.change",
    "executor.forget",
    "executor.recheck",
    "executor.register",
    "executor.setEnabled",
    "executor.warm",
    "host.recentFolders",
    "settings.write",
    "thread.setMode",
    "todo.submitSecret",
    "access.grant",
    "access.listChanges",
    "access.listGrants",
    "access.listSessions",
    "access.revoke",
    "device.forget",
    "device.invite",
    "device.list",
    "device.pairing.approve",
    "device.pairing.cancel",
    "device.pairing.invite",
    "device.pairing.listApplications",
    "device.pairing.listInvites",
    "device.pairing.listPending",
    "device.pairing.reject",
    "device.rename",
    "device.renewKey",
    "device.revoke",
    "host.readLifecycle",
    "host.setLifecycle",
    "reach.read",
    "reach.setTailscale",
  ]);
  expect(declaring("toolReceipt")).toEqual(["attachment.upload"]);
  expect(declaring("whileNotAccepting")).toEqual(["environment.upgrade"]);
  expect(declaring("returned")).toEqual([
    "git.readStatus",
    "thread.changeLifecycle",
    "thread.readEarlierSettled",
    "thread.readPage",
  ]);
  expect(declaring("recheck")).toEqual([
    "executor.cancelLogin",
    "executor.readLogin",
    "executor.readQuota",
    "executor.refreshQuota",
    "executor.startLogin",
    "terminal.list",
    "terminal.open",
    "terminal.resize",
  ]);
  const special = new Set(
    Object.keys(plain).flatMap((trait) => declaring(trait as keyof typeof plain)),
  );
  expect(special.size).toBe(53);
}, 5000);

test("twenty-six methods may come from any source", () => {
  expect(sharedMethods()).toEqual([
    "environment.upgrade",
    "executor.configure",
    "executor.refresh",
    "forge.account",
    "input.cancelQueued",
    "input.dropUnknown",
    "input.editQueued",
    "input.releaseQueue",
    "input.reorderQueue",
    "input.sendQueuedNow",
    "input.resendUnknown",
    "input.send",
    "input.steer",
    "project.register",
    "project.repositorySource",
    "round.forceStop",
    "round.forceStopStatus",
    "round.readStop",
    "round.stop",
    "settings.read",
    "settings.write",
    "thread.rename",
    "thread.start",
    "worktree.prepare",
    "worktree.prepareFromCheckout",
    "worktree.retrySetup",
  ]);
}, 5000);

test("the offers keep the order and the minors server.hello has always sent", () => {
  expect(offers).toEqual([
    { feature: "timelineItems", minor: 0 },
    { feature: "directoryDiff", minor: 0 },
    { feature: "attachmentTransfers", minor: 3 },
    { feature: "forgeConflictHistory", minor: 0 },
    { feature: "privateSecretSubmission", minor: 0 },
    { feature: "queueEditing", minor: 0 },
    { feature: "scheduledTasks", minor: 0 },
    { feature: "startFromCheckout", minor: 0 },
    { minor: 2 },
    { minor: 2 },
    { minor: 4 },
    { minor: 5 },
    { minor: 6 },
    { minor: 7 },
    { minor: 8 },
    { minor: 9 },
    { minor: 10 },
    { minor: 11 },
    { feature: "liveContent", minor: 0 },
    { minor: 12 },
    { minor: 13 },
    { minor: 14 },
    { minor: 15 },
    { minor: 16 },
    { minor: 17 },
    { minor: 17 },
    { minor: 18 },
    { minor: 19 },
    { minor: 20 },
    { minor: 21 },
    { minor: 22 },
    { minor: 23 },
  ]);
}, 5000);

function stringLiterals(source: string) {
  const found: string[] = [];
  const templates: number[] = [];
  let at = 0;
  function quoted(close: string) {
    let text = "";
    for (at++; at < source.length && source[at] !== close; at++) {
      if (source[at] === "\\") at++;
      text += source[at];
    }
    at++;
    found.push(text);
  }
  function template() {
    let text = "";
    for (; at < source.length; at++) {
      if (source[at] === "\\") text += source[++at];
      else if (source[at] === "`") {
        at++;
        found.push(text);
        return;
      } else if (source.startsWith("${", at)) {
        at += 2;
        found.push(text);
        templates.push(0);
        return;
      } else text += source[at];
    }
  }
  while (at < source.length) {
    const here = source[at];
    if (source.startsWith("//", at)) at = source.indexOf("\n", at) + 1 || source.length;
    else if (source.startsWith("/*", at)) at = source.indexOf("*/", at) + 2;
    else if (here === '"' || here === "'") quoted(here);
    else if (here === "`") {
      at++;
      template();
    } else if (here === "{" && templates.length) {
      templates.push((templates.pop() ?? 0) + 1);
      at++;
    } else if (here === "}" && templates.length) {
      at++;
      const depth = templates.pop() ?? 0;
      if (depth === 0) template();
      else templates.push(depth - 1);
    } else at++;
  }
  return found;
}

test("the scanner reads strings, template parts and nothing from comments", () => {
  const source = [
    'const a = "input.send"; // "thread.start"',
    "/* 'round.stop' */ const b = 'git.readStatus';",
    'const c = `x${a === "todo.answer" ? `in ${b}` : { k: 1 }}y`;',
  ].join("\n");
  expect(stringLiterals(source)).toEqual([
    "input.send",
    "git.readStatus",
    "x",
    "todo.answer",
    "in ",
    "",
    "y",
  ]);
}, 5000);

test("the thread connection names no method", () => {
  const methods = new Set<string>([
    ...Object.values(REQUEST_METHODS).map((definition) => definition.method),
    PRIVATE_SECRET_METHOD.method,
    "session.authenticate",
  ]);
  expect(methods.size).toBeGreaterThan(160);
  const source = readFileSync(join(import.meta.dir, "../connection/thread-connection.ts"), "utf8");
  const literals = stringLiterals(source);
  expect(literals).toContain("server.hello");
  expect(literals).toContain("perStreamFlowControl");
  expect(literals.filter((literal) => methods.has(literal))).toEqual([]);
}, 5000);
