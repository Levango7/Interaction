import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../src/components/ErrorBoundary.js";

function Boom(): never {
  throw new Error("kaboom");
}

describe("ErrorBoundary 渲染安全网", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.doUnmock("../src/App.js");
    vi.resetModules();
  });

  it("子树 render 抛错时显示中文 fallback，而不是白屏", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText("页面渲染出错了")).toBeInTheDocument();
    expect(screen.getByText(/避免整页白屏/)).toBeInTheDocument();
    expect(screen.getByText("kaboom")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "重新加载" }),
    ).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("正常子树原样渲染，不显示 fallback", () => {
    render(
      <ErrorBoundary>
        <div>正常内容</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText("正常内容")).toBeInTheDocument();
    expect(screen.queryByText("页面渲染出错了")).toBeNull();
  });

  it("main 入口真的用 ErrorBoundary 包住 App：App 渲染崩溃也显示 fallback", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    document.body.innerHTML = '<div id="root"></div>';
    vi.resetModules();
    vi.doMock("../src/App.js", () => ({
      default: () => {
        throw new Error("App 崩了");
      },
    }));

    await import("../src/main.js");

    await waitFor(() =>
      expect(screen.getByText("页面渲染出错了")).toBeInTheDocument(),
    );
    expect(screen.getByText(/避免整页白屏/)).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
