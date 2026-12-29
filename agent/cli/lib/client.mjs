// Prism CLI 与冒烟脚本共用的内核客户端 —— 只走 docs/prism/CONTRACT.md §2 的
// HTTP/SSE 契约，不复制内核逻辑。零依赖（Node 内置 fetch / stream）。

function baseUrl() {
  return (process.env.PRISM_BASE_URL ?? "http://127.0.0.1:18787").replace(
    /\/$/,
    "",
  );
}
function authToken() {
  return process.env.PRISM_AUTH_TOKEN?.trim() || null;
}

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function authHeaders() {
  const token = authToken();
  return token ? { authorization: "Bearer " + token } : {};
}

async function request(path, options = {}) {
  const response = await fetch(baseUrl() + path, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...authHeaders(),
      ...(options.headers ?? {}),
    },
  });
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json")
    ? await response.json()
    : null;
  if (!response.ok || !body || body.ok !== true) {
    const error = body?.error ?? {};
    throw new ApiError(
      response.status,
      typeof error.code === "string" ? error.code : "request_failed",
      typeof error.message === "string" ? error.message : "request failed",
    );
  }
  return body.data;
}

function parseEventBlock(block) {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

async function streamEvents(sessionId, after, onEvent, signal, options = {}) {
  const stopWhen = options.stopWhen;

  try {
    const response = await fetch(
      baseUrl() +
        "/api/sessions/" +
        encodeURIComponent(sessionId) +
        "/events?after=" +
        encodeURIComponent(String(after)),
      { signal, headers: authHeaders() },
    );
    if (!response.ok) {
      throw new ApiError(response.status, "stream_failed", "event stream failed");
    }
    if (!response.body) throw new Error("event stream had no body");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const read = await reader.read();
      if (read.done) return;
      buffer += decoder.decode(read.value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = parseEventBlock(block);
        if (event) {
          // `chat` 的交互审批要等 stdin；必须 await 才能让同一事件在请求
          // 审批后再继续读流。同步回调（打印/记录）不受影响。
          await onEvent(event);
          if (stopWhen && stopWhen(event)) {
            try {
              await reader.cancel();
            } catch {
              /* 流可能已被服务端关闭 */
            }
            return;
          }
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } catch (error) {
    // Ctrl+C / 调用方 abort 是正常的结束方式，不打印错误、不设失败退出码。
    if (signal && signal.aborted && error && error.name === "AbortError") return;
    throw error;
  }
}

export { ApiError, baseUrl, request, streamEvents };
