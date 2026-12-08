import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MODE,
  MODE_STORAGE_KEY,
  applyMode,
  loadMode,
  modePlaceholder,
  parseMode,
  saveMode,
} from "../src/lib/mode.js";

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.agentMode;
});

describe("Agent 模式", () => {
  it("非法值回落工作模式，三种合法模式保留", () => {
    expect(parseMode(null)).toBe(DEFAULT_MODE);
    expect(parseMode("chaos")).toBe("work");
    expect(parseMode("code")).toBe("code");
    expect(parseMode("design")).toBe("design");
  });

  it("save / load 往返，并写到 <html data-agent-mode>", () => {
    saveMode("code");
    expect(localStorage.getItem(MODE_STORAGE_KEY)).toBe("code");
    expect(loadMode()).toBe("code");
    applyMode("design");
    expect(document.documentElement.dataset.agentMode).toBe("design");
  });

  it("输入框占位文案随模式变化", () => {
    expect(modePlaceholder("code")).toContain("代码");
    expect(modePlaceholder("design")).toContain("界面");
    expect(modePlaceholder("work")).toContain("任务");
  });
});
