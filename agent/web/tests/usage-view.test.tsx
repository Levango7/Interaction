import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageView } from "../src/components/UsageView.js";
import { getUsageSummary } from "../src/lib/api.js";
import type { UsageSummary } from "../src/lib/types.js";

vi.mock("../src/lib/api.js", () => ({ getUsageSummary: vi.fn() }));

const mockGet = vi.mocked(getUsageSummary);

const emptySummary: UsageSummary = {
  hasUsage: false,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  modelCalls: 0,
};

const dataSummary: UsageSummary = {
  hasUsage: true,
  inputTokens: 38000,
  outputTokens: 2000,
  totalTokens: 40000,
  modelCalls: 7,
};

const costSummary: UsageSummary = {
  ...dataSummary,
  cost: {
    currency: "¥",
    input: 0.0304,
    output: 0.0304,
    total: 0.0608,
    priceInputPerMillion: 2,
    priceOutputPerMillion: 8,
    estimated: true,
  },
};

function stubMatchMedia(narrow: boolean) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) => ({
      matches: narrow && query.includes("760px"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    }),
  );
}

beforeEach(() => {
  mockGet.mockReset();
  mockGet.mockResolvedValue({ summary: dataSummary });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("独立用量页 · 八态 DOM 契约", () => {
  it("加载中：有可见文案，不渲染主角数字", async () => {
    let resolveFetch: (value: { summary: UsageSummary }) => void = () => undefined;
    mockGet.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    render(<UsageView />);
    const loading = screen.getByTestId("usage-loading");
    expect(loading).toHaveTextContent("正在加载用量…");
    expect(loading.textContent?.trim()).not.toBe("");
    expect(screen.queryByTestId("usage-total")).toBeNull();
    resolveFetch({ summary: dataSummary });
    await waitFor(() => expect(screen.getByTestId("usage-total")).toBeInTheDocument());
  });

  it("无用量：诚实空态，不出现假 0 / 主角 / 明细节点", async () => {
    mockGet.mockResolvedValue({ summary: emptySummary });
    render(<UsageView />);
    const empty = await screen.findByTestId("usage-empty");
    expect(empty).toHaveTextContent("暂无真实用量，统计自本功能启用起累计");
    expect(screen.queryByTestId("usage-total")).toBeNull();
    expect(screen.queryByTestId("usage-input")).toBeNull();
    expect(screen.queryByTestId("usage-output")).toBeNull();
    expect(screen.getByTestId("usage-page").textContent).not.toContain("0 token");
    expect(screen.queryByTestId("usage-cost-row")).toBeNull();
    expect(screen.queryByTestId("usage-cost-note")).toBeNull();
  });

  it("有数据：≈ 合计、脚注、输入/输出纯数字、模型调用次数同屏", async () => {
    render(<UsageView />);
    const total = await screen.findByTestId("usage-total");
    expect(total).toHaveTextContent("≈ 合计");
    expect(total).toHaveTextContent("40,000");
    expect(total).toHaveTextContent("tokens");
    expect(total).toHaveAttribute(
      "aria-label",
      "约合计 40000 tokens，合计等于输入加输出",
    );
    expect(screen.getByTestId("usage-total-footnote")).toHaveTextContent(
      "合计 = 输入 + 输出",
    );
    expect(screen.getByTestId("usage-total-footnote").textContent).toBe(
      "合计 = 输入 + 输出",
    );
    expect(screen.getByTestId("usage-input").textContent).toBe("38,000");
    expect(screen.getByTestId("usage-output").textContent).toBe("2,000");
    expect(screen.getByTestId("usage-calls").textContent).toMatch(/模型调用 \d+ 次/);
    expect(screen.getByTestId("usage-calls")).toHaveTextContent("模型调用 7 次");
  });

  it("未配单价：金额行与提示整节点不存在，也不出现「未配置单价」", async () => {
    render(<UsageView />);
    await screen.findByTestId("usage-total");
    expect(screen.queryByTestId("usage-cost-row")).toBeNull();
    expect(screen.queryByTestId("usage-cost-note")).toBeNull();
    expect(screen.getByTestId("usage-page").textContent).not.toContain("未配置单价");
  });

  it("有金额：金额行与账单脚注同一父节点，文案逐字一致", async () => {
    mockGet.mockResolvedValue({ summary: costSummary });
    render(<UsageView />);
    const costRow = await screen.findByTestId("usage-cost-row");
    const note = within(costRow).getByTestId("usage-cost-note");
    expect(note.textContent).toBe("估算，以供应商账单为准");
    expect(costRow).toHaveTextContent("≈ ¥0.0608");
    expect(costRow.querySelector("strong")).toHaveAttribute(
      "aria-label",
      "估算金额 0.0608 ¥，以供应商账单为准",
    );
  });

  it("离线：说明 + 可点重试，且缓存说明仍在；重试成功后显示真实数字", async () => {
    mockGet
      .mockRejectedValueOnce(new Error("kernel down"))
      .mockResolvedValueOnce({ summary: dataSummary });
    render(<UsageView />);
    const error = await screen.findByTestId("usage-error");
    expect(error).toHaveTextContent("无法连接内核，暂不显示用量");
    const retry = screen.getByTestId("usage-retry");
    expect(retry.tagName).toBe("BUTTON");
    expect(screen.queryByTestId("usage-total")).toBeNull();
    expect(screen.getByTestId("usage-cache-section")).toBeInTheDocument();
    await userEvent.click(retry);
    await screen.findByTestId("usage-total");
    expect(screen.queryByTestId("usage-error")).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it("demo 内核：横幅逐字展示，并同时命中无用量空态，无示例数字", async () => {
    mockGet.mockResolvedValue({ summary: emptySummary });
    render(<UsageView demo />);
    const banner = await screen.findByTestId("usage-demo-banner");
    expect(banner.textContent).toBe("演示内核不产生真实模型调用，因此没有真实用量");
    expect(screen.getByTestId("usage-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("usage-total")).toBeNull();
  });

  it("缓存说明恒真：恰好四行，每行只有文字状态、无数字位", async () => {
    mockGet.mockResolvedValue({ summary: costSummary });
    render(<UsageView />);
    await screen.findByTestId("usage-total");
    const section = screen.getByTestId("usage-cache-section");
    expect(section).toHaveTextContent("缓存指标");
    expect(section).toHaveTextContent("模型未回报这些字段，本页不估算。");
    const rows = screen.getAllByTestId("usage-cache-row");
    expect(rows).toHaveLength(4);
    const labels = ["缓存命中率", "缓存写入", "缓存命中", "新增输入"];
    rows.forEach((row, index) => {
      expect(row.querySelector("dt")?.textContent).toBe(labels[index]);
      const dd = row.querySelector("dd");
      expect(dd?.textContent).toBe("当前内核不提供");
      expect(dd?.textContent).not.toMatch(/\d/);
      expect(row).toHaveAttribute("aria-label", `${labels[index]}：当前内核不提供`);
    });
    expect(document.querySelector('[data-testid^="usage-cache-value"]')).toBeNull();
  });

  it("窄屏仅重排不改文案：data-layout=narrow，无横向数字节点", async () => {
    stubMatchMedia(true);
    render(<UsageView />);
    expect(screen.getByTestId("usage-page")).toHaveAttribute("data-layout", "narrow");
    await screen.findByTestId("usage-total");
    expect(screen.getByText("用量统计")).toBeInTheDocument();
    expect(screen.getByTestId("usage-refresh")).toHaveTextContent("刷新");
  });

  it("刷新：重新取数并原地更新，不改动 DOM 结构", async () => {
    mockGet
      .mockResolvedValueOnce({ summary: dataSummary })
      .mockResolvedValueOnce({
        summary: { ...dataSummary, inputTokens: 39000, totalTokens: 41000 },
      });
    render(<UsageView />);
    await screen.findByTestId("usage-total");
    await userEvent.click(screen.getByTestId("usage-refresh"));
    await waitFor(() =>
      expect(screen.getByTestId("usage-input").textContent).toBe("39,000"),
    );
    expect(screen.getByTestId("usage-total")).toHaveTextContent("41,000");
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it("宽屏是默认布局，标题可聚焦且只有刷新一个常规焦点", async () => {
    render(<UsageView />);
    await screen.findByTestId("usage-total");
    expect(screen.getByTestId("usage-page")).toHaveAttribute("data-layout", "wide");
    const title = screen.getByTestId("usage-title");
    expect(title.tagName).toBe("H1");
    expect(title).toHaveAttribute("tabindex", "-1");
    expect(document.querySelectorAll("button")).toHaveLength(1);
  });
});
