/* global document, getComputedStyle */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (n, ok, d="") => { results.push(ok); console.log(`${ok?"PASS":"FAIL"} ${n}${d?" :: "+d:""}`); };
const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const ctx = browser.contexts()[0];
const pages = ctx.pages();
const main = pages.find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
await main.waitForLoadState("domcontentloaded");
await main.reload({ waitUntil: "domcontentloaded" });
await sleep(700);
// 1 首启无独立 onboarding 窗口
check("1 无独立 onboarding 窗口", !pages.some((p) => p.url().includes("onboarding.html")));
// 2 引导条文案（clean user-data 应 needsModelSetup=true）
const g = await main.getByText("当前尚未配置模型 Key", { exact: false }).first();
const gc = await g.count().catch(() => 0);
const gt = gc ? await g.textContent() : "";
check("2 首启引导条文案定稿", gc > 0 && gt.includes("去 设置 → 模型设置 填一下"), gt.slice(0, 80));
// 3 点引导进设置页模型分类，就地表单
if (gc) { await main.getByText("去模型设置", { exact: true }).first().click().catch(() => g.click()); await sleep(500); }
const s = await main.evaluate(() => ({
  base: Boolean(document.querySelector('input[placeholder="https://api.openai.com/v1"]')),
  key: Boolean(document.querySelector('input[placeholder="sk-…"]')),
  price: Boolean(document.querySelector('input[placeholder="输入价"]')),
  save: [...document.querySelectorAll("button")].some((b)=>b.textContent?.includes("保存并生效")),
  clear: [...document.querySelectorAll("button")].some((b)=>b.textContent?.includes("清除密钥，用演示内核")),
  inSettings: Boolean(document.querySelector(".settings-page")),
}));
check("3 就地表单三输入 + 三按钮", s.base && s.key && s.price && s.save && s.clear, JSON.stringify(s));
// 4 风格统一：非 onboarding 私有深色
const style = await main.evaluate(() => {
  const base = document.querySelector('input[placeholder="https://api.openai.com/v1"]');
  if (!base) return { found: false };
  const cs = getComputedStyle(base);
  return { found: true, dark: cs.backgroundColor === "rgb(18, 22, 29)" || cs.color === "rgb(232, 236, 243)", inSettingsGroup: Boolean(document.querySelector(".settings-group")) };
});
check("4 风格统一（无私有深色）", style.found && !style.dark && style.inSettingsGroup, JSON.stringify(style));
// 5 半配单价报错
const pi = main.locator('input[placeholder="输入价"]').first();
const po = main.locator('input[placeholder="输出价"]').first();
if (await pi.count() && await po.count()) {
  await pi.fill("2"); await po.fill("");
  await main.getByRole("button", { name: /保存并生效/ }).first().click();
  await sleep(400);
  const err = await main.getByText("输入价和输出价要一起填", { exact: false }).first().count().catch(()=>0);
  check("5 半配单价就地报错", err > 0, `err=${err}`);
} else check("5 半配单价就地报错", false, "无输入");
const p = results.filter(Boolean).length;
console.log(`\nSUMMARY ${p}/${results.length}`);
process.exit(p === results.length ? 0 : 1);
