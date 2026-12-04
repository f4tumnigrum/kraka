import {
  canonicalHttpOrigin,
  exactLinkedOrigin,
  type EnvironmentId,
  type RouteCatalog,
} from "@kraka/protocol";
import { sessionMachineLabel } from "@kraka/client-runtime";
import { type LinkedPairingOptions, type LinkedProblem, pairLinkedMachine } from "./linked-pairing";
import {
  changeMachineBook,
  createBrowserCredentials,
  dropEnvironmentRecords,
  dropLinkedEnvironment,
  readBrowserCatalog,
  readMachineBook,
  type MachineBook,
} from "./storage";
import { openWorkLink, type WorkLink, type WorkLinkOptions, type WorkReadable } from "./work-link";

export interface LinkedMachine {
  readonly environmentId: EnvironmentId;
  readonly origin: string;
  readonly link: WorkLink;
}

export interface BrowserMachinesState {
  readonly remotes: readonly LinkedMachine[];
  readonly book: MachineBook;
}

export type AddProgress =
  | { readonly kind: "connecting" }
  | { readonly kind: "confirming"; readonly code: string }
  | {
      readonly kind: "added";
      readonly environmentId: EnvironmentId;
      readonly label: string | null;
    }
  | { readonly kind: "failed"; readonly problem: LinkedProblem };

export interface BrowserMachines {
  readonly serving: WorkLink;
  readonly state: WorkReadable<BrowserMachinesState>;
  readonly add: (text: string, report: (step: AddProgress) => void) => () => void;
  readonly remove: (environmentId: string) => Promise<boolean>;
  readonly rename: (id: string, name: string | null) => Promise<void>;
  readonly close: () => void;
}

export interface BrowserMachinesOptions {
  readonly serving?: WorkLinkOptions;
  readonly remote?: (environmentId: EnvironmentId) => Omit<WorkLinkOptions, "environment">;
  readonly pairing?: LinkedPairingOptions;
  readonly labelWaitMs?: number;
  readonly forgetWaitMs?: number;
}

type Row = RouteCatalog["environments"][number];

function linkedOriginOf(row: Row): string | null {
  const page = location.origin;
  if (row.pinnedIdentity === null) return null;
  if (row.routes.some((route) => canonicalHttpOrigin(route.endpoint, URL) === page)) return null;
  const linked = row.routes.flatMap((route) => {
    const endpoint = exactLinkedOrigin(canonicalHttpOrigin(route.endpoint, URL) ?? "", URL);
    return endpoint === null || endpoint === page ? [] : [{ id: route.id, endpoint }];
  });
  return (linked.find((route) => route.id === row.preferredRouteId) ?? linked[0])?.endpoint ?? null;
}

function cleanName(name: string | null): string | null {
  const clean = name?.replace(/\s+/g, " ").trim() ?? "";
  return clean === "" ? null : clean.slice(0, 60);
}

function settle<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export async function openBrowserMachines(
  options: BrowserMachinesOptions = {},
): Promise<BrowserMachines> {
  const labelWaitMs = options.labelWaitMs ?? 10_000;
  const forgetWaitMs = options.forgetWaitMs ?? 5_000;
  let closed = false;
  let current: BrowserMachinesState = { remotes: [], book: await readMachineBook() };
  const listeners = new Set<() => void>();
  const publish = (next: BrowserMachinesState) => {
    current = next;
    for (const listener of [...listeners]) listener();
  };
  const state: WorkReadable<BrowserMachinesState> = {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const watchers = new Map<WorkLink, () => void>();

  const learn = (link: WorkLink) => {
    const remember = () => {
      const snapshot = link.state.get();
      const identity = snapshot.identity;
      const label = sessionMachineLabel(snapshot.session);
      if (closed || identity === null || label === null) return;
      if (current.book.labels[identity.id] === label) return;
      void changeMachineBook((book) =>
        book.labels[identity.id] === label
          ? book
          : { ...book, labels: { ...book.labels, [identity.id]: label } },
      ).then(
        (book) => {
          if (!closed) publish({ ...current, book });
        },
        () => undefined,
      );
    };
    watchers.set(link, link.state.subscribe(remember));
    remember();
  };

  const openRemote = (environmentId: EnvironmentId, origin: string): LinkedMachine => {
    const link = openWorkLink({ ...options.remote?.(environmentId), environment: environmentId });
    learn(link);
    return { environmentId, origin, link };
  };

  const serving = openWorkLink(options.serving);
  learn(serving);

  const catalog = await readBrowserCatalog().catch(() => null);
  const remotes: LinkedMachine[] = [];
  if (catalog?.kind === "ready")
    for (const row of catalog.catalog.environments) {
      const origin = linkedOriginOf(row);
      if (origin === null) continue;
      const found = await createBrowserCredentials({
        origin: location.origin,
        environmentId: row.environmentId,
      }).discover(row.environmentId);
      if (found.kind === "notRegistered" || found.kind === "storageUnavailable") continue;
      remotes.push(openRemote(row.environmentId, origin));
    }
  publish({ ...current, remotes });

  const close = (link: WorkLink) => {
    watchers.get(link)?.();
    watchers.delete(link);
    link.close();
  };

  const waitForLabel = (link: WorkLink): Promise<string | null> =>
    new Promise((resolve) => {
      let stop: () => void = () => undefined;
      const timer = setTimeout(() => {
        stop();
        resolve(null);
      }, labelWaitMs);
      const check = () => {
        const session = link.state.get().session;
        if (session.phase !== "sendable") return;
        clearTimeout(timer);
        stop();
        resolve(sessionMachineLabel(session));
      };
      stop = link.state.subscribe(check);
      check();
    });

  return {
    serving,
    state,
    add(text, report) {
      let cancelled = false;
      const cancel = pairLinkedMachine(
        text,
        (step) => {
          if (cancelled || closed) return;
          if (step.kind !== "paired") return report(step);
          if (current.remotes.some((machine) => machine.environmentId === step.environmentId))
            return report({ kind: "failed", problem: "known" });
          const machine = openRemote(step.environmentId, step.origin);
          publish({ ...current, remotes: [...current.remotes, machine] });
          void waitForLabel(machine.link).then((label) => {
            if (!cancelled && !closed)
              report({
                kind: "added",
                environmentId: step.environmentId,
                label: label ?? current.book.labels[step.environmentId] ?? null,
              });
          });
        },
        options.pairing,
      );
      return () => {
        cancelled = true;
        cancel();
      };
    },
    async remove(environmentId) {
      const machine = current.remotes.find((each) => each.environmentId === environmentId);
      if (machine === undefined) return false;
      const held = machine.link.state.get();
      if (held.session.phase === "sendable" && held.device !== null)
        await settle(
          machine.link.rpc("device.forget", { deviceId: held.device.deviceId }),
          forgetWaitMs,
        );
      publish({
        ...current,
        remotes: current.remotes.filter((each) => each !== machine),
      });
      await settle(machine.link.forget(), forgetWaitMs);
      close(machine.link);
      await createBrowserCredentials({
        origin: location.origin,
        environmentId: machine.environmentId,
      })
        .forget()
        .catch(() => undefined);
      await dropLinkedEnvironment(machine.environmentId).catch(() => false);
      await dropEnvironmentRecords(machine.environmentId).catch(() => undefined);
      const book = await changeMachineBook((book) => {
        const names = { ...book.names };
        const labels = { ...book.labels };
        delete names[machine.environmentId];
        delete labels[machine.environmentId];
        return { names, labels };
      }).catch(() => null);
      if (book !== null && !closed) publish({ ...current, book });
      return true;
    },
    async rename(id, name) {
      const clean = cleanName(name);
      const book = await changeMachineBook((book) => {
        if ((book.names[id] ?? null) === clean) return book;
        const names = { ...book.names };
        if (clean === null) delete names[id];
        else names[id] = clean;
        return { ...book, names };
      });
      if (!closed) publish({ ...current, book });
    },
    close() {
      if (closed) return;
      closed = true;
      close(serving);
      for (const machine of current.remotes) close(machine.link);
      listeners.clear();
    },
  };
}
