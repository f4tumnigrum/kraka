import { mount } from "./app/mount";
import { loadBaseFonts } from "./design-system/appearance/appearance-fonts";
import { webPlatform } from "./platform/web-platform";

const root = document.getElementById("root");
if (root !== null) {
  void loadBaseFonts();
  void webPlatform().then((platform) => {
    mount(root, platform);
  });
}
