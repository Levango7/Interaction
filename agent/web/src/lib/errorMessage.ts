import { ApiError } from "./api.js";

/**
 * 错误文案中文映射。
 *
 * 错误码来源：后端 HTTP envelope 的 `error.code`（由 ApiError 携带）与前端本地码
 * （request_failed / request_timeout / stream_failed）。界面上不该把英文原样丢给用户，
 * 统一经这里转成可读中文；未知码再退回原始 message，仍不可读时给兜底文案。
 */
const ERROR_MESSAGES: Record<string, string> = {
  request_failed: "请求失败，请稍后重试",
  request_timeout: "请求超时，请检查网络后重试",
  stream_failed: "事件流已中断，正在尝试重新连接",
  approval_rejected: "审批被拒绝",
  approval_already_consumed: "该审批已被处理，无需重复操作",
  approval_arguments_changed: "审批参数已变化，请重新发起",
  unknown_tool: "未知工具",
  tool_not_allowed: "该工具在当前场景下不可用",
  tool_not_available_in_mode: "该工具在当前权限模式下不可用",
  bad_request: "请求参数有误",
  not_found: "请求的资源不存在",
  unauthorized: "登录状态已失效，请重新连接",
  forbidden: "没有权限执行此操作",
  internal_error: "服务内部错误，请稍后重试",
  read_only_mode: "当前处于只读模式，只能读取，不能修改",
  plan_mode_write_blocked: "当前为计划模式，只出计划，不执行写入",
  not_resumable: "没有可继续的运行（缺少未完成检查点）",
  busy: "当前会话正在运行，请稍后再试",
  circuit_open: "连续失败过多，已暂时熔断，请稍后再试",
  unknown_model: "未知模型",
  invalid_mode: "无效的 Agent 模式",
  invalid_permission_mode: "无效的审批策略",
  invalid_reasoning: "无效的推理档位",
  stale_approval: "审批已过期，请重新发起",
  already_resolved: "该审批已被处理，无需重复操作",
};

const NETWORK_ERROR_MESSAGE = "网络连接失败，请检查网络后重试";
const FALLBACK_MESSAGE = "发生未知错误，请稍后重试";
const MODEL_TIMEOUT_MESSAGE = "模型响应超时，请检查网络后重试";

/** fetch 网络层失败在各引擎下的典型措辞（Chrome/Node/WebKit）。 */
const NETWORK_ERROR_PATTERN =
  /failed to fetch|fetch failed|networkerror|network request failed|load failed|err_network|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|network is unreachable/i;

/**
 * 服务端把模型调用的原始异常放进 run.failed.message 时，去掉供应商响应/
 * 密钥等内部细节，只映射成用户能行动的中文。识别不了的保持原样（历史行为）。
 */
function modelErrorMessage(message: string): string | null {
  const text = message.trim();
  if (
    /^(model timeout|model request timed out)$/i.test(text) ||
    /operation was aborted due to timeout|signal timed out/i.test(text)
  ) {
    return MODEL_TIMEOUT_MESSAGE;
  }
  const statusMatch = text.match(/^model request failed:\s*HTTP\s+(\d{3})\b/i);
  if (statusMatch) {
    const status = Number(statusMatch[1]);
    if (status === 401 || status === 403) {
      return "模型服务鉴权失败，请检查 API Key 或权限设置";
    }
    if (status === 404) {
      return "模型服务地址或模型不存在，请检查 Base URL 与模型名";
    }
    if (status === 429) {
      return "模型服务限流或额度不足，请稍后重试";
    }
    if (status >= 500) {
      return "模型服务暂时不可用，请稍后重试";
    }
    return "模型请求失败（HTTP " + String(status) + "），请稍后重试";
  }
  if (/^model error:\s*/i.test(text)) return "模型服务返回错误，请稍后重试";
  if (/^model response (had no body|contained no choices)$/i.test(text)) {
    return "模型返回了空响应，请稍后重试";
  }
  if (NETWORK_ERROR_PATTERN.test(text)) return NETWORK_ERROR_MESSAGE;
  return null;
}

/** 把任意异常/错误码转成给用户看的中文文案（不抛错、总有返回）。 */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return (
      ERROR_MESSAGES[error.code] ??
      modelErrorMessage(error.message) ??
      (error.message || "请求失败，请稍后重试")
    );
  }
  if (error instanceof Error) {
    const mapped = modelErrorMessage(error.message);
    if (mapped) return mapped;
    if (NETWORK_ERROR_PATTERN.test(error.message)) return NETWORK_ERROR_MESSAGE;
    return error.message || FALLBACK_MESSAGE;
  }
  if (typeof error === "string") {
    return ERROR_MESSAGES[error] ?? modelErrorMessage(error) ?? (error || FALLBACK_MESSAGE);
  }
  return FALLBACK_MESSAGE;
}
