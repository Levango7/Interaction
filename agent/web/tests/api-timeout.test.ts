import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  REQUEST_TIMEOUT_MS,
  getTools,
  getUsageSummary,
} from "../src/lib/api.js";

/** fetch 永远挂着，只有 signal abort 时才拒绝（模拟真实浏览器行为）。 */
function hangingFetch() {
  return vi.fn((_path: string, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      const abortError = () => {
        const error = new Error("The operation was aborted");
        error.name = "AbortError";
        return error;
      };
      if (init?.signal?.aborted) {
        reject(abortError());
        return;
      }
      init?.signal?.addEventListener("abort", () => reject(abortError()));
    });
  });
}

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => ({ ok: true, data }),
  } as unknown as Response;
}

describe("请求超时（api.request）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fetch 永不返回时，到点以 request_timeout 拒绝", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);

    const captured = getTools().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

    const error = await captured;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("request_timeout");
    expect((error as ApiError).message).toBe("request timed out");
  });

  it("尊重调用方传入的 signal：取消时按取消拒绝，不误报超时", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const captured = getUsageSummary(controller.signal).catch(
      (error: unknown) => error,
    );
    controller.abort();

    const error = await captured;
    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as Error).name).toBe("AbortError");
  });

  it("正常响应后清掉计时器，超时不再误触发", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ tools: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getTools()).resolves.toEqual({ tools: [] });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
