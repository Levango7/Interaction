/* global document */
// 逐项审查设置页：进入设置 → 遍历左侧 24 分类 → 抓主区 DOM 事实 + 典型页截图
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const PROBE = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const context = browser.contexts()[0];
const main = context.pages().find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
if (!main) throw new Error("无主窗口");
await main.waitForLoadState("domcontentloaded");

// 进入设置页：优先点引导条「去模型设置」，否则找任意「设置」入口
let inSettings = await main.locator(".settings-page").count().catch(() => 0);
if (!inSettings) {
  // 优先侧栏 aria-label=设置 的按钮（稳定入口）
  const setBtn = main.locator('[aria-label="设置"]').first();
  if (await setBtn.count()) await setBtn.click();
  else {
    const guide = main.getByText("去模型设置", { exact: true }).first();
    if (await guide.count()) await guide.click();
  }
  await sleep(500);
}
inSettings = await main.locator(".settings-page").count().catch(() => 0);
console.log("IN_SETTINGS=" + inSettings);
if (!inSettings) {
  console.log("BODY=" + (await main.evaluate(() => (document.body.innerText || "").slice(0, 500))));
  process.exit(2);
}

// 左侧分类按钮列表（section 名 + 分类名 + 计数）
const navs = await main.evaluate(() => {
  const out = [];
  document.querySelectorAll(".settings-nav-section").forEach((sec) => {
    const title = sec.querySelector(".settings-nav-title")?.textContent?.trim() || "";
    sec.querySelectorAll("button").forEach((b) => {
      out.push({ section: title, title: b.querySelector("span")?.textContent?.trim() || b.textContent?.trim(), text: b.textContent?.trim() });
    });
  });
  return out;
});
console.log("NAV_COUNT=" + navs.length);

const rows = [];
for (let i = 0; i < navs.length; i++) {
  const nav = navs[i];
  // 用 section+title 精确定位按钮并点击（在 evaluate 内直接 click）
  const clicked = await main.evaluate(({ section, title }) => {
    for (const sec of document.querySelectorAll(".settings-nav-section")) {
      if ((sec.querySelector(".settings-nav-title")?.textContent?.trim() || "") !== section) continue;
      for (const b of sec.querySelectorAll("button")) {
        if ((b.querySelector("span")?.textContent?.trim() || b.textContent?.trim()) === title) {
          b.click();
          return true;
        }
      }
    }
    return false;
  }, { section: nav.section, title: nav.title });
  if (!clicked) { rows.push({ ...nav, error: "按钮未找到" }); continue; }
  await sleep(120);
  const mainInfo = await main.evaluate(() => {
    const head = document.querySelector(".settings-main-head h1")?.textContent?.trim() || "";
    const items = [];
    document.querySelectorAll(".settings-main .settings-item").forEach((it) => {
      const cls = it.className || "";
      const name = it.querySelector("strong")?.textContent?.trim() || "";
      const desc = it.querySelector(".settings-item-copy > span")?.textContent?.trim() || "";
      const em = it.querySelector("em")?.textContent?.trim() || "";
      const isBtn = it.tagName === "BUTTON";
      const disabled = it.getAttribute("aria-disabled") === "true";
      const hasControl = Boolean(it.querySelector(".settings-item-control"));
      const title = it.getAttribute("title") || "";
      items.push({ name, desc, em, isBtn, disabled, hasControl, title, cls: cls.replace("settings-item", "").trim() });
    });
    const fullText = (document.querySelector(".settings-main")?.innerText || "").trim();
    return { head, itemCount: items.length, items, fullText };
  });
  rows.push({ ...nav, ...mainInfo });
}

// 输出结构化结果
fs.writeFileSync(path.join(PROBE, "audit-settings.json"), JSON.stringify(rows, null, 2));
for (const r of rows) {
  const flags = (r.items || []).map((it) => `${it.name}[${it.em || "-"}${it.isBtn ? ",按钮" : it.disabled ? ",灰" : ""}${it.hasControl ? ",控件" : ""}]`).join(" ");
  const ic = (r.itemCount !== undefined && r.itemCount !== null) ? r.itemCount : (r.error || 0);
  console.log(`\n【${r.section}/${r.title}】head=${r.head || "-"} items=${ic}`);
  console.log("  " + (flags || "(空)"));
  if (r.fullText && r.itemCount === 1) console.log("  全文: " + r.fullText.replace(/\n+/g, " | ").slice(0, 220));
}

// 典型页截图：浏览器控制 / 记忆 / 使用统计 / 钩子 / 版本
const shotTargets = ["浏览器控制", "记忆", "使用统计", "钩子", "版本"];
for (const t of shotTargets) {
  const idx = navs.findIndex((n) => n.title === t);
  if (idx < 0) continue;
  const nav = navs[idx];
  const ok = await main.evaluate(({ section, title }) => {
    for (const sec of document.querySelectorAll(".settings-nav-section")) {
      if ((sec.querySelector(".settings-nav-title")?.textContent?.trim() || "") !== section) continue;
      for (const b of sec.querySelectorAll("button")) {
        if ((b.querySelector("span")?.textContent?.trim() || b.textContent?.trim()) === title) { b.click(); return true; }
      }
    }
    return false;
  }, { section: nav.section, title: nav.title });
  if (!ok) continue;
  await sleep(200);
  const buf = await main.screenshot({ animations: "disabled", timeout: 15000 }).catch(async () => {
    const cdp = await context.newCDPSession(main);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  });
  const safe = t.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, "_");
  fs.writeFileSync(path.join(PROBE, `audit-${safe}.png`), buf);
  console.log(`SHOT ${t} bytes=${buf.length}`);
}

process.exit(0);
