import { mount } from "./app/mount";
import { loadBaseFonts } from "./design-system/appearance/appearance-fonts";
import { desktopPlatform } from "./platform/desktop-platform";
import { environmentFor } from "./platform/environment";
import { webPlatform } from "./platform/web-platform";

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
      const environment = await environmentFor(opening.info.language.language);
      window.history.replaceState(null, "", opening.route);
      mount(root, desktopPlatform(bridge, opening, environment));
    });
  }
}
