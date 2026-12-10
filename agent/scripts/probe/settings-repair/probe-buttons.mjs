/* global document */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");
const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const context = browser.contexts()[0];
const main = context.pages().find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
const btns = await main.evaluate(() => [...document.querySelectorAll("button,[role=button]")].map((b) => ({
  t: (b.textContent||"").trim().slice(0,40), title: b.getAttribute("title")||"", aria: b.getAttribute("aria-label")||"", cls: (b.className||"").toString().slice(0,50)
})).filter((x)=>x.t||x.title||x.aria));
console.log(JSON.stringify(btns, null, 1));
console.log("HAS_GUIDE=" + await main.getByText("去模型设置",{exact:false}).count());
process.exit(0);
