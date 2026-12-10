/* global document */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const ctx = browser.contexts()[0];
const main = ctx.pages().find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
await main.waitForLoadState("domcontentloaded");
const inSettings = await main.locator(".settings-page").count();
console.log("IN_SETTINGS=" + inSettings);
// 真实鼠标点击「版本」导航项
const btn = main.locator(".settings-nav button").filter({ hasText: "版本" }).first();
console.log("BTN_COUNT=" + await btn.count());
await btn.click();
await sleep(400);
const d = await main.evaluate(() => ({
  head: document.querySelector(".settings-main-head h1")?.textContent?.trim(),
  current: [...document.querySelectorAll(".settings-nav button[aria-current=page]")].map((b) => b.textContent.trim()),
  hasVersionPanel: Boolean(document.querySelector('[data-testid="version-panel"]')),
}));
console.log(JSON.stringify(d));
process.exit(0);
