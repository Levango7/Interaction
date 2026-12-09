/**
 * 模型连通性探针 —— onboarding「测试连接」用。
 *
 * 与内核的模型客户端（`agent/server/src/model.ts`）**同一套请求口径**，
 * 但只做最小连通性验证，不实现完整流式客户端：
 *   POST {base}/chat/completions，body = { model, messages:[{role:"user",content:"ping"}],
 *   max_tokens:1, stream:false }
 *
 * 零 Electron 依赖（plain Node，可单测）。**不落盘 Key**——Key 只在内存里
 * 参与这一次请求，不进日志、不返回值。
 */

function completionEndpoint(baseUrl) {
  let base = String(baseUrl || "").trim();
  while (base.endsWith("/")) base = base.slice(0, -1);
  const url = new URL(base);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("model base URL must use http or https");
  }
  if (!url.pathname.endsWith("/chat/completions")) {
    url.pathname = url.pathname + "/chat/completions";
  }
  return url.toString();
}

function readableMessage(error, status) {
  if (status === 401 || status === 403) {
    return "密钥被拒绝：请检查 API Key 是否正确、是否对该端点有效。";
  }
  if (status === 404) {
    return "端点不存在：请确认 Base URL 填到 /v1 为止（路径由内核补 /chat/completions）。";
  }
  if (status === 429) {
    return "请求过于频繁或额度用尽：请稍后再试，或检查该端点的用量/配额。";
  }
  if (status >= 500) {
    return "模型服务端报错（HTTP " + status + "）：请稍后重试。";
  }
  if (status) {
    return "连接返回 HTTP " + status + "，无法确认模型可用。";
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out|abort/i.test(message)) {
    return "连接超时：请检查 Base URL 是否可达、网络是否正常。";
  }
  if (/ENOTFOUND|ECONNREFUSED|getaddrinfo|fetch failed/i.test(message)) {
    return "无法连接到该地址：请检查 Base URL 是否正确、主机是否可达。";
  }
  return "连接失败：" + message;
}

/**
 * 测试模型连通性。
 * @param {{ base: string, model?: string, key?: string, timeoutMs?: number }} input
 * @returns {Promise<{ ok: boolean, code: string, message: string }>}
 */
async function testModelConnection(input) {
  const base = typeof input?.base === "string" ? input.base : "";
  const model = typeof input?.model === "string" ? input.model : "";
  const key = typeof input?.key === "string" ? input.key : "";
  const timeoutMs = Number(input?.timeoutMs) > 0 ? Number(input.timeoutMs) : 15_000;

  if (!base.trim()) {
    return { ok: false, code: "missing_base_url", message: "请先填写 Base URL。" };
  }
  let endpoint;
  try {
    endpoint = completionEndpoint(base);
  } catch {
    return {
      ok: false,
      code: "invalid_base_url",
      message: "Base URL 必须是 http/https 开头的完整地址。",
    };
  }
  if (!key.trim()) {
    return {
      ok: false,
      code: "missing_key",
      message: "请先填写 API Key（留空表示不更换已保存的 Key）。",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("probe timeout")), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: "Bearer " + key,
      },
      body: JSON.stringify({
        ...(model ? { model } : {}),
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        code: "http_" + response.status,
        message: readableMessage(null, response.status),
      };
    }
    return { ok: true, code: "ok", message: "连接成功，模型可用。" };
  } catch (error) {
    if (error?.name === "AbortError") {
      return {
        ok: false,
        code: "timeout",
        message: "连接超时：请检查 Base URL 是否可达、网络是否正常。",
      };
    }
    return {
      ok: false,
      code: "network",
      message: readableMessage(error, 0),
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { testModelConnection, completionEndpoint, readableMessage };
