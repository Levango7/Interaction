import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "../src/components/Composer.js";
import type { UsageSnapshot, Workspace } from "../src/lib/types.js";

const workspace: Workspace = {
  id: "ws",
  projectId: "p",
  name: "默认工作区",
  root: "F:/demo",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const baseSnapshot: UsageSnapshot = {
  inputTokens: 2095,
  outputTokens: 121,
  totalTokens: 2216,
  estimatedContextTokens: 811,
  contextTokenBudget: 12000,
  messagesInContext: 10,
  breakdown: {
    systemTokens: 316,
    messageTokens: 368,
    toolResultTokens: 127,
    toolDefinitionTokens: 988,
  },
};

async function openContext(snapshot: UsageSnapshot | null) {
  const onLoadContext = vi.fn().mockResolvedValue(snapshot);
  render(
    <Composer
      disabled={false}
      running={false}
      models={[{ name: "deepseek-chat", demo: false }]}
      defaultModel="deepseek-chat"
      workspace={workspace}
      workspaces={[workspace]}
      onSelectWorkspace={vi.fn()}
      onSend={vi.fn().mockResolvedValue(true)}
      onStop={vi.fn()}
      permissionMode="ask"
      onPermissionModeChange={vi.fn()}
      onLoadContext={onLoadContext}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "上下文容量与用量" }));
  const dialog = await screen.findByRole("dialog", { name: "上下文容量详情" });
  return { dialog, onLoadContext };
}

describe("Composer 估算金额展示", () => {
  it("内核带了 cost：展示金额与「以账单为准」标注", async () => {
    const { dialog } = await openContext({
      ...baseSnapshot,
      cost: {
        currency: "¥",
        input: 0.00419,
        output: 0.000968,
        total: 0.005158,
        priceInputPerMillion: 2,
        priceOutputPerMillion: 8,
        estimated: true,
      },
    });
    expect(within(dialog).getByTestId("estimated-cost").textContent).toContain("¥0.005158");
    expect(within(dialog).getByTestId("estimated-cost").textContent).toContain("本次估算");
    expect(within(dialog).getByTestId("cost-note").textContent).toContain("以供应商账单为准");
  });

  it("小额金额不显示成 ¥0.00（自适应精度）", async () => {
    const { dialog } = await openContext({
      ...baseSnapshot,
      cost: {
        currency: "$",
        input: 0.0000004,
        output: 0.0000001,
        total: 0.0000005,
        priceInputPerMillion: 0.2,
        priceOutputPerMillion: 0.8,
        estimated: true,
      },
    });
    const text = within(dialog).getByTestId("estimated-cost").textContent ?? "";
    expect(text).toContain("$");
    expect(text).not.toContain("$0.00");
  });

  it("未配单价（无 cost）：只显示 token，不显示金额，也不谎报", async () => {
    const { dialog } = await openContext(baseSnapshot);
    expect(dialog.textContent).toContain("模型报告");
    expect(dialog.textContent).toContain("in 2.1k");
    expect(document.querySelector('[data-testid="estimated-cost"]')).toBeNull();
    expect(document.querySelector('[data-testid="cost-note"]')).toBeNull();
  });
});
