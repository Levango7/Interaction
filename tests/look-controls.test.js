/**
 * look-controls.test.js —— Prism 视觉批①：accent 四变体与动效开关的真实行为钉
 * 不只验控件有绑定：启动复现、切换落盘、根属性/body 类同步、非法值回退、层 1 CSS 规则全部覆盖。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadApp } from "./helpers/loadApp.js";

const PREFIX = "wb_agent_";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CSS = fs.readFileSync(path.join(ROOT, "agent-workbench.html"), "utf8");
const MOTION_RULE = "body.reduce-motion *,body.reduce-motion *::before,body.reduce-motion *::after{transition:none!important;animation:none!important}";
const windows = [];

afterEach(() => windows.splice(0).forEach((win) => win.close()));

async function startApp(storage = {}) {
  const win = loadApp({ storage });
  windows.push(win);
  await vi.waitFor(() => expect(win.document.getElementById("chatPanel")._bound).toBe(true));
  return win;
}

describe("Prism 外观控制：accent 与 motion", () => {
  it("层 1 全局规则存在且位于 accent 变体之后；OS 级媒体查询保留", () => {
    expect(CSS.includes(MOTION_RULE), "手动关动效必须有全局 CSS 覆盖，不能只切 body 类").toBe(true);
    expect(CSS.indexOf(MOTION_RULE)).toBeGreaterThan(CSS.indexOf(':root[data-accent="rose"]'));
    expect(CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it("启动时按专用键复现 accent 与 motion（不是只回显控件）", async () => {
    const win = await startApp({
      [PREFIX + "accent"]: JSON.stringify("sky"),
      [PREFIX + "motion"]: "false",
    });
    expect(win.document.documentElement.getAttribute("data-accent")).toBe("sky");
    expect(win.document.body.classList.contains("reduce-motion")).toBe(true);
    expect(win.document.getElementById("cfgAccent").value).toBe("sky");
    expect(win.document.getElementById("cfgMotion").checked).toBe(false);
  });

  it("accent 下拉切换真落盘并改根属性；非法存储值回退随主题", async () => {
    const win = await startApp({ [PREFIX + "accent"]: JSON.stringify("bogus") });
    const sel = win.document.getElementById("cfgAccent");
    expect(win.document.documentElement.hasAttribute("data-accent")).toBe(false);
    expect(sel.value).toBe("");

    sel.value = "rose";
    sel.dispatchEvent(new win.Event("change"));
    expect(win.localStorage.getItem(PREFIX + "accent")).toBe(JSON.stringify("rose"));
    expect(win.document.documentElement.getAttribute("data-accent")).toBe("rose");

    sel.value = "";
    sel.dispatchEvent(new win.Event("change"));
    expect(win.localStorage.getItem(PREFIX + "accent")).toBe(JSON.stringify(""));
    expect(win.document.documentElement.hasAttribute("data-accent")).toBe(false);
  });

  it("motion 关/开双向都先落盘，并同步 body.reduce-motion", async () => {
    const win = await startApp();
    const chk = win.document.getElementById("cfgMotion");
    expect(chk.checked).toBe(true);
    expect(win.document.body.classList.contains("reduce-motion")).toBe(false);

    chk.checked = false;
    chk.dispatchEvent(new win.Event("change"));
    expect(win.localStorage.getItem(PREFIX + "motion")).toBe("false");
    expect(win.document.body.classList.contains("reduce-motion")).toBe(true);

    chk.checked = true;
    chk.dispatchEvent(new win.Event("change"));
    expect(win.localStorage.getItem(PREFIX + "motion")).toBe("true");
    expect(win.document.body.classList.contains("reduce-motion")).toBe(false);
  });
});
