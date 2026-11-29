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

  it("特殊主题启动时也恢复 accent/motion（setTheme 路径不依赖 applyTheme）", async () => {
    const win = await startApp({
      [PREFIX + "theme"]: "aurora",
      [PREFIX + "cfg"]: JSON.stringify({ theme: "aurora" }),
      [PREFIX + "accent"]: JSON.stringify("sky"),
      [PREFIX + "motion"]: "false",
    });
    expect(win.document.documentElement.getAttribute("data-theme")).toBe("aurora");
    expect(win.document.documentElement.getAttribute("data-accent")).toBe("sky");
    expect(win.document.body.classList.contains("reduce-motion")).toBe(true);
    expect(win.document.getElementById("cfgAccent").value).toBe("sky");
    expect(win.document.getElementById("cfgMotion").checked).toBe(false);
  });

  it("accent 四变体全部用 !important 压过自定义主题 inline 令牌（真实级联由 e2e 复核）", () => {
    const rules = CSS.split("\n").filter((ln) => /^:root\[data-accent="(?:amber|sky|celadon|rose)"\]\{/.test(ln));
    expect(rules.length, "应有四条 accent 变体规则").toBe(4);
    for (const rule of rules) {
      for (const tk of ["--accent", "--on-accent", "--accent-soft"]) {
        const re = new RegExp(tk + ":[^;}]+!important");
        expect(rule, rule + " 缺 " + tk + "!important；inline 自定义主题会压过变体").toMatch(re);
      }
    }
  });

  it("save() 失败时不弹成功回执，并把控件回滚到已落盘值", async () => {
    const win = await startApp();
    const sel = win.document.getElementById("cfgAccent");
    const chk = win.document.getElementById("cfgMotion");
    win.toast = vi.fn();
    const orig = win.Storage.prototype.setItem;
    win.Storage.prototype.setItem = function (k, v) {
      if (k === PREFIX + "accent" || k === PREFIX + "motion") throw new Error("quota");
      return orig.call(this, k, v);
    };
    try {
      sel.value = "rose";
      sel.dispatchEvent(new win.Event("change"));
      expect(win.toast).toHaveBeenCalledWith(expect.stringContaining("本地存储写入失败"), "error");
      expect(win.toast).not.toHaveBeenCalledWith(expect.stringContaining("主题色已切换"), "ok");
      expect(win.document.documentElement.hasAttribute("data-accent")).toBe(false);
      expect(sel.value).toBe("");

      win.toast.mockClear();
      chk.checked = false;
      chk.dispatchEvent(new win.Event("change"));
      expect(win.toast).toHaveBeenCalledWith(expect.stringContaining("本地存储写入失败"), "error");
      expect(win.toast).not.toHaveBeenCalledWith(expect.stringContaining("动效已关"), "ok");
      expect(win.document.body.classList.contains("reduce-motion")).toBe(false);
      expect(chk.checked).toBe(true);
    } finally {
      win.Storage.prototype.setItem = orig;
    }
  });

  it("save() 成功仍弹一次成功回执；重复 bind 不叠加监听", async () => {
    const win = await startApp();
    win.toast = vi.fn();
    win.bindLookControls();
    win.bindLookControls();
    const sel = win.document.getElementById("cfgAccent");
    sel.value = "rose";
    sel.dispatchEvent(new win.Event("change"));
    expect(win.localStorage.getItem(PREFIX + "accent")).toBe(JSON.stringify("rose"));
    expect(win.document.documentElement.getAttribute("data-accent")).toBe("rose");
    expect(win.toast).toHaveBeenCalledTimes(1);
    expect(win.toast).toHaveBeenCalledWith(expect.stringContaining("主题色已切换"), "ok");
  });

  it("外观面板不在 DOM 时 applyAccent/applyMotion 不抛", async () => {
    const win = await startApp();
    win.document.getElementById("cfgAccent").remove();
    win.document.getElementById("cfgMotion").remove();
    expect(() => { win.applyAccent(); win.applyMotion(); }).not.toThrow();
  });
});
