import { mount } from "./app/mount";
import { loadBaseFonts } from "./design-system/appearance/appearance-fonts";
import { desktopPlatform, desktopWorkLink } from "./platform/desktop-platform";
import { webPlatform } from "./platform/web-platform";
import { machinesFor } from "./platform/work";

const root = document.getElementById("root");
if (root !== null) {
  void loadBaseFonts();
  const bridge = window.kraka;
  if (bridge === undefined) {
    void webPlatform().then((platform) => {
      mount(root, platform);
    });
  } else {
    void bridge.open().then(async (opening) => {
      const machines = await machinesFor(
        opening.info.language.language,
        await desktopWorkLink(bridge),
        { kind: "this" },
        { kind: "desktop" },
      );
      window.history.replaceState(null, "", opening.route);
      mount(root, desktopPlatform(bridge, opening, machines));
    });
  }
}
