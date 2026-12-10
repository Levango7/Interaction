/* global document, getComputedStyle */
// 真机 CDP 复验：设置页三类修复（契约 §6 A-E 判据）
// 前置：bundle 已重建且含 usage-panel/version-panel/placeholder-note/前往扩展页 标记
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const PROBE = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
};

const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const context = browser.contexts()[0];
const main = context.pages().find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
if (!main) throw new Error("无主窗口");
await main.waitForLoadState("domcontentloaded");
// 内核静态服务实时读磁盘；重建 bundle 后必须 reload 才能加载新 hash（否则假红）
await main.reload({ waitUntil: "domcontentloaded" });
await sleep(700);
const loadedJs = await main.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")).join(","));
console.log("LOADED_JS=" + loadedJs);
check("页面已加载新 bundle（index-DT2d8ryO）", loadedJs.includes("index-DT2d8ryO"), loadedJs);

// 进入设置页
const inSettings = await main.locator(".settings-page").count().catch(() => 0);
if (!inSettings) {
  const setBtn = main.locator('[aria-label="设置"]').first();
  if (await setBtn.count()) await setBtn.click();
  else {
    const guide = main.getByText("去模型设置", { exact: true }).first();
    if (await guide.count()) await guide.click();
  }
  await sleep(500);
}
check("进入设置页", (await main.locator(".settings-page").count()) > 0);

// 按分类标题点击左侧导航
const clickNav = async (title) => {
  const ok = await main.evaluate((title) => {
    for (const sec of document.querySelectorAll(".settings-nav-section")) {
      for (const b of sec.querySelectorAll("button")) {
        if ((b.querySelector("span")?.textContent?.trim() || b.textContent?.trim()) === title) { b.click(); return true; }
      }
    }
    return false;
  }, title);
  await sleep(250);
  return ok;
};

// ============ A 组 · 使用统计页 ============
await clickNav("使用统计");
await sleep(900); // 等待 onLoadContext 异步
const a1 = await main.evaluate(() => {
  const panel = document.querySelector('[data-testid="usage-panel"]');
  return { panel: Boolean(panel), head: document.querySelector(".settings-main-head h1")?.textContent?.trim() || "", text: (panel?.innerText || "") };
});
check("A1 使用统计面板存在 + h1 正确", a1.panel && a1.head === "使用统计", JSON.stringify({ panel: a1.panel, head: a1.head }));
check("A10 使用统计页无「未接入」谎报", !a1.text.includes("未接入"), a1.text.slice(0, 100));
// 判断当前处于哪个态并做对应断言
const state = await main.evaluate(() => {
  const q = (id) => Boolean(document.querySelector(`[data-testid="${id}"]`));
  return {
    ready: q("usage-input-tokens"),
    noSession: q("usage-no-session"),
    offline: q("usage-offline"),
    noPrice: q("usage-no-price"),
    cost: q("usage-estimated-cost"),
    demo: document.querySelector('[data-testid="usage-panel"]')?.innerText?.includes("演示内核") || false,
  };
});
console.log("  STATE " + JSON.stringify(state));
if (state.ready) {
  const a = await main.evaluate(() => {
    const t = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() || "";
    const bar = document.querySelector('[data-testid="usage-context-bar"] span');
    return { in: t("usage-input-tokens"), out: t("usage-output-tokens"), total: t("usage-total-tokens"), barWidth: bar?.style?.width || "", breakdown: document.querySelector('[data-testid="usage-breakdown"]')?.innerText || "" };
  });
  check("A2 token 三项非空 + 占比条宽度合法", Boolean(a.in && a.out && a.total) && /^\d+(\.\d+)?%$/.test(a.barWidth), JSON.stringify(a));
  check("A4 构成明细四项齐全", ["消息", "工具结果", "系统提示", "工具定义"].every((k) => a.breakdown.includes(k)), a.breakdown.replace(/\n/g, " "));
  if (state.cost) {
    const note = await main.locator('[data-testid="usage-cost-note"]').textContent().catch(() => "");
    check("A5 成本口径说明正确", note.includes("按配置单价估算，以供应商账单为准"), note);
  } else if (state.noPrice) {
    const np = await main.locator('[data-testid="usage-no-price"]').textContent().catch(() => "");
    check("A6 未配单价明确态 + 无虚构金额", np.includes("未配置单价") && !a1.text.includes("¥0"), np);
  }
} else if (state.noSession) {
  const ns = await main.locator('[data-testid="usage-no-session"]').textContent().catch(() => "");
  check("A7 无会话态文案正确", ns.includes("当前没有可统计的会话"), ns);
} else if (state.offline) {
  const of = await main.locator('[data-testid="usage-offline"]').textContent().catch(() => "");
  check("A8 离线态文案正确且无谎报", of.includes("未连接内核") && !of.includes("未接入"), of);
} else {
  check("A 组：使用统计有明确态（ready/no-session/offline）", false, JSON.stringify(state));
}

// ============ B 组 · 版本页 ============
await clickNav("版本");
await sleep(400);
const b = await main.evaluate(() => {
  const q = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() || "";
  const panel = document.querySelector('[data-testid="version-panel"]');
  return {
    panel: Boolean(panel), head: document.querySelector(".settings-main-head h1")?.textContent?.trim() || "",
    app: q("version-app"), kernel: q("version-kernel"), model: q("version-model"), models: q("version-models"),
    provider: q("version-provider"), workspace: q("version-workspace"), uptime: q("version-uptime"), offline: q("version-offline"),
    text: panel?.innerText || "",
    buttons: panel?.querySelectorAll('button,[role="button"]').length || 0,
  };
});
check("B1 版本面板存在 + h1 正确", b.panel && b.head === "版本", JSON.stringify({ panel: b.panel, head: b.head }));
if (b.offline) {
  check("B5 版本离线态正确", b.offline.includes("未连接内核"), b.offline);
} else {
  check("B2 应用版本/内核/模型字段可信", /^v\S+/.test(b.app) && Boolean(b.kernel) && Boolean(b.model), JSON.stringify({ app: b.app, kernel: b.kernel, model: b.model }));
  check("B6 无虚构界面版本 + 无「只读」+ 无假交互", !b.text.includes("界面版本") && !b.text.includes("只读") && b.buttons === 0, JSON.stringify({ buttons: b.buttons, hasFake: b.text.includes("界面版本") || b.text.includes("只读") }));
}

// ============ C 组 · 9 张占位卡 ============
const placeholders = [
  ["浏览器控制", "browser"], ["电脑控制", "device"], ["记忆", "memory"], ["子智能体", "subagent"],
  ["钩子", "hooks"], ["向量搜索", "vector"], ["数据同步", "sync"], ["归档", "archive"], ["Worktrees", "worktrees"],
];
let cPass = 0;
for (const [title, id] of placeholders) {
  await clickNav(title);
  const c = await main.evaluate((id) => {
    const note = document.querySelector(`[data-testid="placeholder-note"][data-category="${id}"]`);
    if (!note) return { found: false };
    const cs = getComputedStyle(note);
    const p = note.querySelector("p")?.textContent?.trim() || "";
    return {
      found: true, text: p,
      hasIcon: Boolean(note.querySelector(".settings-placeholder-note-icon svg")),
      clickable: note.hasAttribute("onclick") || note.getAttribute("role") === "button" || cs.cursor === "pointer",
      hasFake: /即将|敬请期待|可用|\d{4}年/.test(p),
      gridColumn: cs.gridColumnStart + "/" + cs.gridColumnEnd,
    };
  }, id);
  const ok = c.found && c.text.includes("当前版本尚未接入") && c.text.includes("属于后续规划") && c.hasIcon && !c.clickable && !c.hasFake;
  if (ok) cPass++;
  check(`C1-C4 占位卡 ${title}`, ok, JSON.stringify(c));
}
check(`C 组汇总：9 张占位卡`, cPass === 9, `${cPass}/9`);

// ============ D 组 · 跳转文案 ============
let dPass = 0;
for (const title of ["插件", "技能", "MCP 服务器"]) {
  await clickNav(title);
  const d = await main.evaluate(() => {
    const items = [...document.querySelectorAll(".settings-main .settings-item")];
    const it = items.find((x) => ["插件", "技能", "MCP"].some((n) => x.textContent?.includes(n)));
    if (!it) return { found: false };
    const em = it.querySelector("em")?.textContent?.trim() || "";
    const cls = it.className || "";
    return { found: true, em, isAction: cls.includes("is-action"), isUnavailable: cls.includes("is-unavailable"), opacity: getComputedStyle(it).opacity };
  });
  const ok = d.found && d.em === "前往扩展页" && d.isAction && !d.isUnavailable && d.opacity === "1";
  if (ok) dPass++;
  check(`D1-D3 跳转文案 ${title}`, ok, JSON.stringify(d));
}
check(`D 组汇总：3 处跳转文案`, dPass === 3, `${dPass}/3`);

// ============ E 组 · 搜索态回归 ============
await main.locator(".settings-search input").fill("用量");
await sleep(250);
const e1 = await main.evaluate(() => {
  const items = [...document.querySelectorAll(".settings-main .settings-item")];
  const usage = items.find((x) => x.textContent?.includes("用量统计"));
  return { found: Boolean(usage), text: usage?.textContent?.trim() || "" };
});
check("E1 搜索「用量」无残留谎报", e1.found && !e1.text.includes("未接入"), e1.text);
await main.locator(".settings-search input").fill("浏览器");
await sleep(250);
check("E2 搜索「浏览器」正常显示不崩溃", (await main.locator(".settings-main .settings-item").count()) > 0);

// 截图存档
const shot = async (title, name) => {
  await clickNav(title);
  await sleep(250);
  const buf = await main.screenshot({ animations: "disabled", timeout: 15000 }).catch(async () => {
    const cdp = await context.newCDPSession(main);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  });
  fs.writeFileSync(path.join(PROBE, name), buf);
  console.log(`SHOT ${name} bytes=${buf.length}`);
};
if (state.ready || state.noSession || state.offline) await shot("使用统计", "repair-usage.png");
await shot("版本", "repair-version.png");
await shot("记忆", "repair-placeholder.png");

const total = results.length;
const passed = results.filter((r) => r.ok).length;
console.log(`\nSUMMARY total=${total} passed=${passed} failed=${total - passed}`);
process.exit(passed === total ? 0 : 1);
