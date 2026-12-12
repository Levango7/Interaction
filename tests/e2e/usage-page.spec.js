/**
 * usage-page.spec.js —— 设置页用量子页 A12 真机取证（真实模型调用 → 设置内打开 → 刷新仍在）
 * ----------------------------------------------------------------------------
 * 与仓库现有 e2e 的区别（重要，别直接 npm run e2e 期待它跑）：
 *   · 现有 tests/e2e 面向旧单文件 agent-workbench.html，用 _fixture 注入 localStorage。
 *   · 本规格面向新的 React 客户端 agent/web，需要：内核在跑（且配好真实模型 + #38 单价），
 *     Vite dev server 在跑。显式 E2E_USAGE=1 才启用，避免污染旧套件。
 *
 * 启动：
 *   1) AGENT_MODEL_PRICE_INPUT=2 AGENT_MODEL_PRICE_OUTPUT=8 AGENT_MODEL_API_KEY=... \
 *      npm run dev -w server
 *   2) npm run dev -w web
 *   3) E2E_USAGE=1 PRISM_WEB_URL=http://127.0.0.1:5173/ npm run e2e -- \
 *      --project=desktop-1280x800 -g "用量页 A12"
 *
 * 取证点：刷新前/后各一张截图落在 test-results/，供 Phase 4 核对无假数。
 */
const { test, expect } = require("@playwright/test");

const WEB_URL = process.env.PRISM_WEB_URL || "http://127.0.0.1:5173/";

async function openUsage(page) {
  await page.goto(WEB_URL);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .getByRole("navigation", { name: "设置分类" })
    .getByRole("button", { name: "使用统计", exact: true })
    .click();
  await expect(page.getByTestId("usage-page")).toBeVisible();
}

function numeric(text) {
  const match = String(text).replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  if (!match) throw new Error("没有可比对的数字：" + text);
  return Number(match[0]);
}

test.describe("用量页 A12 真机取证", () => {
  test.beforeAll(() => {
    test.skip(
      !process.env.E2E_USAGE,
      "set E2E_USAGE=1 且启动内核（真实模型 + 单价）与 agent/web dev server",
    );
  });

  test("真实调用后打开用量页，刷新后 token 与估算金额不变", async ({ page }) => {
    await page.goto(WEB_URL);
    /* 用真实模型发一条会回报 usage 的消息；演示内核不写 usage_records，用例会明确失败。 */
    const composer = page.locator(".composer textarea, .composer input[type=text]").first();
    await composer.fill("请只回复一个字：好");
    await composer.press("Enter");
    await expect(page.locator(".chat-message.assistant").last()).toBeVisible({
      timeout: 60_000,
    });

    await openUsage(page);
    const total = page.getByTestId("usage-total");
    await expect(total).toBeVisible();
    expect(await total.textContent()).toContain("≈");
    expect(await page.getByTestId("usage-calls").textContent()).toMatch(/模型调用 [1-9]\d* 次/);

    const before = {
      input: (await page.getByTestId("usage-input").textContent()).trim(),
      output: (await page.getByTestId("usage-output").textContent()).trim(),
      calls: (await page.getByTestId("usage-calls").textContent()).trim(),
      cost: await page.getByTestId("usage-cost-row").textContent(),
    };
    await page.screenshot({ path: "test-results/usage-a12-before-reload.png", fullPage: true });

    await page.reload();
    await openUsage(page);
    await expect(page.getByTestId("usage-input")).toHaveText(before.input);
    await expect(page.getByTestId("usage-output")).toHaveText(before.output);
    await expect(page.getByTestId("usage-calls")).toHaveText(before.calls);
    expect(await page.getByTestId("usage-cost-row").textContent()).toBe(before.cost);
    await page.screenshot({ path: "test-results/usage-a12-after-reload.png", fullPage: true });
  });

  test("金额与 #38 Composer 同一次调用同源，且账单脚注同屏", async ({ page }) => {
    await openUsage(page);
    const costRow = page.getByTestId("usage-cost-row");
    await expect(costRow).toBeVisible();
    expect(await page.getByTestId("usage-cost-note").textContent()).toBe(
      "估算，以供应商账单为准",
    );
    const usageAmount = numeric(await costRow.textContent());

    await page.getByRole("button", { name: /返回工作区/ }).click();
    const composerCost = page.getByTestId("estimated-cost");
    await expect(composerCost).toBeVisible();
    expect(numeric(await composerCost.textContent())).toBeCloseTo(usageAmount, 4);
  });
});
