import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSystemPrompt,
  modeInstruction,
  PROMPT_VERSION,
} from "../src/prompts.js";

describe("system prompt contract", () => {
  const prompt = buildSystemPrompt({
    workspaceRoot: "/workspace",
    modelName: "test-model",
  });

  it("保留运行时契约块与新增工具", () => {
    for (const token of [
      "<environment>",
      "<operating_loop>",
      "<runtime_signals>",
      "<tools>",
      "<style>",
      "<completion_audit>",
      "tool_result_read",
      "plan_set",
      "complete_step",
      "state_update",
      "__truncated.handle",
      "__error",
      "Prompt version: " + PROMPT_VERSION,
    ]) {
      assert.equal(
        prompt.includes(token),
        true,
        "系统提示缺少：" + token,
      );
    }
  });

  it("run_code 仅在显式启用时出现在提示与工具清单里", () => {
    assert.equal(prompt.includes("run_code"), false);
    const enabled = buildSystemPrompt({
      workspaceRoot: "/workspace",
      modelName: "test-model",
      runCodeEnabled: true,
    });
    assert.equal(enabled.includes("run_code"), true);
    assert.match(enabled, /2b\./);
  });

  it("未启用 shell 时不提 shell_run，启用时加规则", () => {
    assert.equal(prompt.includes("shell_run"), false);
    const withShell = buildSystemPrompt({
      workspaceRoot: "/workspace",
      modelName: "test-model",
      shellEnabled: true,
    });
    assert.equal(withShell.includes("shell_run"), true);
    assert.match(withShell, /starts with "\$ "/);
  });

  it("模式指令包在 <mode> 块里，仍保留 Active mode 文案", () => {
    for (const mode of ["code", "work", "design"] as const) {
      const instruction = modeInstruction(mode);
      assert.match(instruction, /<mode>/);
      assert.match(instruction, new RegExp("Active mode: " + mode + "\\."));
    }
  });
});
