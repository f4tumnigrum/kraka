import { app, dialog, Notification, shell } from "electron";
import {
  brand,
  localMachine,
  shows,
  sounds,
  type ListRow,
  type NotifyMode,
} from "@kraka/interface-core";
import {
  backgroundAlerts,
  backgroundModel,
  busy,
  idleModel,
  listRow,
  mergedModel,
  trayView,
  type BackgroundModel,
  type BackgroundWords,
} from "./background";
import { focusesOnNoteClick } from "./platform-plan";
import { afterLastWindow, quitPlan, trayWanted, type QuitChoice } from "./residency";
import { threadRoute } from "./thread-links";
import { TrayItemHost } from "./tray";
import type { ListedRow } from "./work-service";

export interface PresenceWork {
  readonly suspend: () => void;
  readonly resume: () => void;
  readonly stopRounds: () => Promise<number>;
}

export interface PresenceHost {
  readonly words: () => BackgroundWords;
  readonly notifyMode: () => NotifyMode;
  readonly quitChoice: () => QuitChoice;
  readonly rememberQuit: (choice: QuitChoice) => Promise<void>;
  readonly show: (route: string | null) => void;
  readonly focused: () => boolean;
}

export type QuitDecision = "exit" | "leave" | "stop" | "cancel";

const maxBanners = 3;

export class Presence {
  readonly #host: PresenceHost;
  readonly #tray: TrayItemHost;
  readonly #notes = new Set<Notification>();
  #work: PresenceWork | null = null;
  readonly #rows = new Map<string, readonly ListRow[]>();
  readonly #models = new Map<string, BackgroundModel>();
  #model: BackgroundModel = idleModel;
  #background = false;
  #suspended = false;

  constructor(host: PresenceHost) {
    this.#host = host;
    this.#tray = new TrayItemHost({
      open: (thread) => {
        this.#host.show(thread === null ? null : threadRoute(thread.threadId, thread.machine));
      },
      quit: () => {
        app.quit();
      },
    });
  }

  attach(work: PresenceWork): void {
    this.#work = work;
  }

  get model(): BackgroundModel {
    return this.#model;
  }

  get rounds(): number {
    return this.#models.get(localMachine)?.rounds ?? 0;
  }

  listed(machine: string, listed: readonly ListedRow[]): void {
    const rows = listed.map(listRow);
    const alerts = backgroundAlerts(this.#rows.get(machine) ?? null, rows);
    this.#rows.set(machine, rows);
    this.#models.set(machine, backgroundModel(rows, machine));
    this.#model = mergedModel([...this.#models.values()]);
    if (this.#background || !this.#host.focused()) this.#alert(machine, alerts);
    this.#settle();
  }

  forgetMachine(machine: string): void {
    this.#rows.delete(machine);
    if (!this.#models.delete(machine)) return;
    this.#model = mergedModel([...this.#models.values()]);
    this.#settle();
  }

  windowOpened(): void {
    this.#background = false;
    if (this.#suspended) {
      this.#suspended = false;
      this.#work?.resume();
    }
    this.#refresh();
  }

  retext(): void {
    this.#refresh();
  }

  lastWindowClosed(): void {
    this.#background = true;
    this.#settle();
  }

  async decideQuit(): Promise<QuitDecision> {
    const work = this.#work;
    const rounds = this.rounds;
    if (work === null) return "exit";
    const plan = quitPlan(rounds, this.#host.quitChoice());
    if (plan === "stop") {
      await work.stopRounds();
      return "stop";
    }
    if (plan !== "ask") return plan;
    const words = this.#host.words();
    const answer = await dialog.showMessageBox({
      type: "question",
      message: words.ask(rounds),
      detail: words.askDetail,
      buttons: [words.keep, words.stop, words.cancel],
      defaultId: 0,
      cancelId: 2,
    });
    if (answer.response === 2) return "cancel";
    const choice: QuitChoice = answer.response === 1 ? "stop" : "keep";
    await this.#host.rememberQuit(choice).catch(() => undefined);
    if (choice === "stop") {
      await work.stopRounds();
      return "stop";
    }
    return "leave";
  }

  close(): void {
    this.#tray.destroy();
    for (const note of this.#notes) note.close();
    this.#notes.clear();
  }

  #settle(): void {
    const working = busy(this.#model);
    if (this.#background && !working) {
      if (afterLastWindow(process.platform, false) === "quit") {
        app.quit();
        return;
      }
      if (!this.#suspended) {
        this.#suspended = true;
        this.#work?.suspend();
      }
    }
    this.#refresh();
  }

  #refresh(): void {
    const visible = trayWanted(busy(this.#model), this.#background);
    this.#tray.show(trayView(this.#model, this.#host.words(), visible));
    if (APP_BUILD === "test")
      Reflect.set(globalThis, "krakaBackground", {
        model: this.#model,
        tray: this.#tray.view,
        background: this.#background,
        suspended: this.#suspended,
      });
  }

  #alert(machine: string, alerts: readonly ListRow[]): void {
    const mode = this.#host.notifyMode();
    if (alerts.length === 0 || mode === "off") return;
    if (!shows(mode) || !Notification.isSupported()) {
      if (sounds(mode)) shell.beep();
      return;
    }
    const words = this.#host.words();
    for (const row of alerts.slice(0, maxBanners)) {
      const threadId = row.summary.threadId;
      const note = new Notification({
        title: row.summary.title === "" ? brand.name : row.summary.title,
        body: words.state(row.state),
        silent: !sounds(mode),
      });
      this.#notes.add(note);
      note.on("close", () => this.#notes.delete(note));
      note.on("failed", () => this.#notes.delete(note));
      note.on("click", () => {
        this.#notes.delete(note);
        this.#host.show(threadRoute(threadId, machine));
        if (focusesOnNoteClick(process.platform)) app.focus({ steal: true });
      });
      note.show();
    }
  }
}
