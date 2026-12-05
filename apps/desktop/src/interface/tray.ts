import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from "electron";
import type { TrayItem, TrayView } from "./background";
import { trayLook } from "./platform-plan";

export interface TrayActions {
  readonly open: (thread: { readonly machine: string; readonly threadId: string } | null) => void;
  readonly quit: () => void;
}

function icon(platform: NodeJS.Platform) {
  const look = trayLook(platform);
  const size = 16;
  const pixels = Buffer.alloc(size * size * 4);
  const middle = (size - 1) / 2;
  for (let y = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - middle, y - middle);
      const ring = distance <= 7 && distance >= 4.5;
      const dot = distance <= 2;
      const at = (y * size + x) * 4;
      const level = ring || dot ? 255 : 0;
      pixels[at] = look.level;
      pixels[at + 1] = look.level;
      pixels[at + 2] = look.level;
      pixels[at + 3] = level;
    }
  const image = nativeImage.createFromBitmap(pixels, { width: size, height: size });
  if (look.template) image.setTemplateImage(true);
  return image;
}

export class TrayItemHost {
  #tray: Tray | null = null;
  #view: TrayView | null = null;
  readonly #actions: TrayActions;

  constructor(actions: TrayActions) {
    this.#actions = actions;
  }

  get view(): TrayView | null {
    return this.#view;
  }

  show(view: TrayView): void {
    this.#view = view;
    if (!view.visible) {
      this.#tray?.destroy();
      this.#tray = null;
      return;
    }
    if (this.#tray === null) {
      const created = new Tray(icon(process.platform));
      if (trayLook(process.platform).clickOpens)
        created.on("click", () => this.#actions.open(null));
      this.#tray = created;
    }
    const tray = this.#tray;
    tray.setToolTip(view.title);
    const template: MenuItemConstructorOptions[] = [];
    let previous: TrayItem["kind"] | null = null;
    for (const item of view.items) {
      if (previous !== null && previous !== item.kind) template.push({ type: "separator" });
      previous = item.kind;
      switch (item.kind) {
        case "status":
          template.push({ label: item.label, enabled: false });
          break;
        case "thread":
          template.push({ label: item.label, click: () => this.#actions.open(item) });
          break;
        case "open":
          template.push({ label: item.label, click: () => this.#actions.open(null) });
          break;
        case "quit":
          template.push({ label: item.label, click: () => this.#actions.quit() });
          break;
      }
    }
    tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  destroy(): void {
    this.#tray?.destroy();
    this.#tray = null;
  }
}
