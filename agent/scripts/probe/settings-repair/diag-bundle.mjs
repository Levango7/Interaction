/* global document */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");
const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const ctx = browser.contexts()[0];
const pages = ctx.pages();
for (const p of pages) console.log("PAGE " + p.url());
const main = pages.find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
if (main) {
  const d = await main.evaluate(() => ({
    scripts: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
    links: [...document.querySelectorAll("link[href]")].map((s) => s.getAttribute("href")),
    hasUsagePanel: Boolean(document.querySelector('[data-testid="usage-panel"]')),
    html: document.documentElement.outerHTML.slice(0, 500),
  }));
  console.log(JSON.stringify(d, null, 2));
}
process.exit(0);
