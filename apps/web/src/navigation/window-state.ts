import {
  type Closing,
  type Layout,
  type Page,
  type Tabs,
  activeTab,
  arrive,
  closeAfter,
  closeOthers,
  closeTab,
  dropConversations,
  moveTab,
  openTab,
  pushClosed,
  samePage,
  selectNumber,
  selectTab,
  stepTab,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import type { Route, SettingsPage } from "./route";

interface WindowState {
  readonly layout: Layout;
  readonly settings: SettingsPage | null;
  readonly item?: string | undefined;
}

export function visibleRoute({ layout, settings, item }: WindowState): Route {
  return settings === null
    ? activeTab(layout.tabs).page
    : { kind: "settings", page: settings, item };
}

export class WindowNavigation {
  readonly state: Store<WindowState>;
  readonly #replace: (route: Page) => void;
  #closed: readonly Page[] = [];

  constructor(layout: Layout, opening: Route, replace: (route: Page) => void) {
    this.#replace = replace;
    const tabs =
      opening.kind === "settings" || samePage(activeTab(layout.tabs).page, opening)
        ? layout.tabs
        : openTab(layout.tabs, opening);
    this.state = new Store(
      {
        layout: { ...layout, tabs },
        settings: opening.kind === "settings" ? opening.page : null,
        item: opening.kind === "settings" ? opening.item : undefined,
      },
      (notify) => {
        notify();
      },
    );
  }

  arrive(route: Route): void {
    const current = this.state.get();
    const settings = route.kind === "settings" ? route.page : null;
    const item = route.kind === "settings" ? route.item : undefined;
    const tabs =
      route.kind === "settings" ? current.layout.tabs : arrive(current.layout.tabs, route);
    if (current.settings !== settings || current.item !== item || current.layout.tabs !== tabs) {
      const layout = current.layout.tabs === tabs ? current.layout : { ...current.layout, tabs };
      this.state.set({ layout, settings, item });
    }
  }

  get page(): Page {
    return activeTab(this.state.get().layout.tabs).page;
  }

  readonly updateLayout = (change: (layout: Layout) => Layout): void => {
    const current = this.state.get();
    const layout = change(current.layout);
    if (layout !== current.layout) {
      this.state.set({ ...current, layout });
    }
  };

  #show(tabs: Tabs, keepSettings = false): void {
    const current = this.state.get();
    const settings = keepSettings ? current.settings : null;
    if (tabs === current.layout.tabs && settings === current.settings) return;
    const before = activeTab(current.layout.tabs).page;
    const after = activeTab(tabs).page;
    this.state.set({
      layout: { ...current.layout, tabs },
      settings,
      item: settings === null ? undefined : current.item,
    });
    if (settings === null && (current.settings !== null || !samePage(before, after))) {
      this.#replace(after);
    }
  }

  open(page: Page, background: boolean): void {
    this.#show(openTab(this.state.get().layout.tabs, page, background), background);
  }

  newTab(): void {
    this.#show(openTab(this.state.get().layout.tabs, { kind: "home" }, false, "end"));
  }

  readonly select = (key: string): void => {
    this.#show(selectTab(this.state.get().layout.tabs, key));
  };

  selectNumber(number: number): void {
    this.#show(selectNumber(this.state.get().layout.tabs, number));
  }

  step(delta: number): void {
    this.#show(stepTab(this.state.get().layout.tabs, delta));
  }

  readonly move = (key: string, index: number): void => {
    this.#show(moveTab(this.state.get().layout.tabs, key, index), true);
  };

  #close(result: Closing): void {
    this.#closed = pushClosed(this.#closed, result.closed);
    this.#show(result.tabs);
  }

  readonly close = (key: string): void => {
    this.#close(closeTab(this.state.get().layout.tabs, key));
  };

  readonly closeOthers = (key: string): void => {
    this.#close(closeOthers(this.state.get().layout.tabs, key));
  };

  readonly closeAfter = (key: string): void => {
    this.#close(closeAfter(this.state.get().layout.tabs, key));
  };

  reopen(): void {
    const page = this.#closed.at(-1);
    if (page !== undefined) {
      this.#closed = this.#closed.slice(0, -1);
      this.open(page, false);
    }
  }

  removeConversations(gone: ReadonlySet<string>): void {
    this.#closed = this.#closed.filter(
      (page) => page.kind !== "conversation" || !gone.has(page.id),
    );
    this.#show(dropConversations(this.state.get().layout.tabs, gone), true);
  }
}
