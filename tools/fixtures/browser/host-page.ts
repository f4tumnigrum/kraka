import { browserPage } from "@kraka/daemon/testing";
import type { Page } from "playwright";

export async function openHostPage(page: Page, origin: string) {
  await page.goto(origin);
  if ((await page.locator("#root").count()) === 0) return;
  await page.goto(new URL("/assets/browser-host.js", origin).href);
  await page.setContent(browserPage());
}
