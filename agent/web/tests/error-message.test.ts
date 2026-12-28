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

  it("模型超时和 Node 网络错误的原始英文会映射成中文", () => {
    expect(errorMessage(new Error("model timeout"))).toBe(
      "模型响应超时，请检查网络后重试",
    );
    expect(errorMessage(new TypeError("fetch failed"))).toBe(
      "网络连接失败，请检查网络后重试",
    );
    expect(errorMessage(new Error("connect ECONNREFUSED 127.0.0.1:9"))).toBe(
      "网络连接失败，请检查网络后重试",
    );
    // useAgent 把 run.failed 的 message 当字符串传给 errorMessage。
    expect(errorMessage("fetch failed")).toBe("网络连接失败，请检查网络后重试");
  });

  it("模型服务的 HTTP 错误按状态给出中文动作提示，不泄露供应商原始 JSON", () => {
    const raw401 =
      'model request failed: HTTP 401 {"error":{"message":"xkiro: Invalid or disabled ClientApiKey"}}';
    const auth = errorMessage(raw401);
    expect(auth).toBe("模型服务鉴权失败，请检查 API Key 或权限设置");
    expect(auth).not.toContain("xkiro");
    expect(errorMessage('model request failed: HTTP 404 {"error":"not found"}')).toBe(
      "模型服务地址或模型不存在，请检查 Base URL 与模型名",
    );
    expect(errorMessage('model request failed: HTTP 429 {"error":"rate limited"}')).toBe(
      "模型服务限流或额度不足，请稍后重试",
    );
    expect(errorMessage('model request failed: HTTP 503 {"error":"bad gateway"}')).toBe(
      "模型服务暂时不可用，请稍后重试",
    );
    expect(errorMessage('model request failed: HTTP 400 {"error":"bad schema"}')).toBe(
      "模型请求失败（HTTP 400），请稍后重试",
    );
    expect(
      errorMessage(
        new ApiError(500, "model_failed", 'model request failed: HTTP 503 {"error":"upstream"}'),
      ),
    ).toBe("模型服务暂时不可用，请稍后重试");
  });

  it("模型流内错误与空响应也给中文提示", () => {
    expect(errorMessage("model error: provider down")).toBe(
      "模型服务返回错误，请稍后重试",
    );
    expect(errorMessage("model response had no body")).toBe(
      "模型返回了空响应，请稍后重试",
    );
    expect(errorMessage("model response contained no choices")).toBe(
      "模型返回了空响应，请稍后重试",
    );
  });
});
