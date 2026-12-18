import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api.js";
import { errorMessage } from "../src/lib/errorMessage.js";

describe("errorMessage 错误文案中文映射", () => {
  it("常见错误码映射为中文，不把英文原样透给用户", () => {
    expect(
      errorMessage(new ApiError(400, "request_timeout", "request timed out")),
    ).toBe("请求超时，请检查网络后重试");
    expect(
      errorMessage(new ApiError(500, "request_failed", "request failed")),
    ).toBe("请求失败，请稍后重试");
    expect(
      errorMessage(new ApiError(500, "stream_failed", "event stream failed")),
    ).toBe("事件流已中断，正在尝试重新连接");
    expect(
      errorMessage(new ApiError(403, "approval_rejected", "rejected")),
    ).toBe("审批被拒绝");
    expect(errorMessage(new ApiError(400, "unknown_tool", "no such tool"))).toBe(
      "未知工具",
    );
  });

  it("网络异常映射为中文网络提示", () => {
    expect(errorMessage(new TypeError("Failed to fetch"))).toBe(
      "网络连接失败，请检查网络后重试",
    );
    expect(errorMessage(new Error("NetworkError when attempting to fetch"))).toBe(
      "网络连接失败，请检查网络后重试",
    );
  });

  it("未知错误码退回原始信息，完全不可读时给兜底中文", () => {
    expect(errorMessage(new ApiError(500, "some_weird_code", "boom"))).toBe("boom");
    expect(errorMessage(123)).toBe("发生未知错误，请稍后重试");
    expect(errorMessage(new Error(""))).toBe("发生未知错误，请稍后重试");
    expect(errorMessage("某个未知字符串")).toBe("某个未知字符串");
  });
});
