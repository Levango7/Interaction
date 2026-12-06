/**
 * 确定性脚本模型 —— 评测专用的 `ModelClient` 实现。
 *
 * **为什么需要它（这是本评测集最重要的一个诚实说明）**：
 * 内核自带的 `FakeModel`（`agent/server/src/model.ts:279`）只能发出
 * `plan_set` / `workspace_write` / `shell_run` 三种工具调用 —— 它的分支只覆盖
 * 「文本里含『计划』」「含『写』」「以 `$ ` 开头」。它**永远不会**发出
 * `workspace_read` / `workspace_list`，也**永远不会**返回 `usage` 或流式 delta。
 *
 * 也就是说：只用 FakeModel，「读文件」这一整类题目**根本测不到**，
 * 「token usage」「首 token 延迟」两项指标也**永远采不到**。
 *
 * 所以本评测集分两层：
 *   - `model: "fake"`     —— 用内核自带的 FakeModel，走真实 HTTP/SSE 契约（黑盒层）
 *   - `model: "scripted"` —— 用这里的脚本模型，走真实 AgentKernel + 真实 ToolRegistry
 *                            + 真实 AgentStore（白盒层），工具序列完全由题目给定
 *
 * 两者都**零联网**：脚本模型不实现任何 IO；FakeModel 也不联网。
 * 脚本模型同样**不是**真实模型 —— 它证明的是「内核这条链路对不对」，
 * 不是「模型聪不聪明」。这一点在 README 与报告里都写明。
 */
import { setTimeout as delay } from "node:timers/promises";

function abortableDelay(ms, signal) {
  if (!ms) return Promise.resolve();
  if (!signal) return delay(ms);
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new Error("aborted"));
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 展开题目里的 `{"$fill": {"char": "a", "bytes": 99000}}` —— 用来构造大体积工具参数，
 * 不必在 JSON 题库里塞 99KB 的字面量。
 */
function expand(value) {
  if (Array.isArray(value)) return value.map(expand);
  if (value && typeof value === "object") {
    const fill = value.$fill;
    if (fill && typeof fill === "object") {
      const char = String(fill.char ?? "a");
      const bytes = Number(fill.bytes ?? 0);
      return char.repeat(Math.ceil(bytes / char.length)).slice(0, bytes);
    }
    const out = {};
    for (const [key, inner] of Object.entries(value)) out[key] = expand(inner);
    return out;
  }
  return value;
}

export class ScriptedModel {
  /**
   * @param {Array<object>} script  每一步的模型返回；下标 = 第几次 complete() 调用
   * @param {{name?: string}} [options]
   */
  constructor(script, options = {}) {
    this.name = options.name ?? "eval-scripted";
    this.isDemo = true;
    this.script = Array.isArray(script) ? script : [];
    this.calls = 0;
    /** 每次 complete() 收到的请求摘要 —— 用来断言「模型到底看见了什么」。 */
    this.requests = [];
  }

  async complete(request) {
    const index = this.calls;
    this.calls += 1;

    const toolMessages = request.messages.filter((m) => m.role === "tool");
    const toolContents = toolMessages.map((m) => String(m.content ?? ""));
    this.requests.push({
      index,
      toolNames: request.tools.map((tool) => tool.name),
      messageCount: request.messages.length,
      roles: request.messages.map((m) => m.role),
      toolContents,
      sawTruncated: toolContents.some((text) =>
        /__truncated|truncated by kernel/.test(text),
      ),
      systemPrompt: String(request.messages[0]?.content ?? ""),
      reasoningEffort: request.reasoningEffort ?? null,
    });

    const step = this.script[index] ?? {
      content: "eval-scripted: 脚本已用尽，按约定收尾。",
      toolCalls: [],
    };

    if (request.signal?.aborted) throw new Error("aborted");
    if (step.delayMs) await abortableDelay(step.delayMs, request.signal);
    if (step.throw) throw new Error(String(step.throw));

    if (Array.isArray(step.deltas)) {
      for (const delta of step.deltas) request.onDelta?.(String(delta));
    }

    return {
      content: step.content ?? "",
      toolCalls: (step.toolCalls ?? []).map((call, position) => ({
        id: call.id ?? "eval-" + String(index) + "-" + String(position),
        name: String(call.name),
        arguments:
          typeof call.arguments === "string"
            ? call.arguments
            : JSON.stringify(expand(call.args ?? {})),
      })),
      ...(step.finishReason ? { finishReason: String(step.finishReason) } : {}),
      ...(step.usage ? { usage: step.usage } : {}),
    };
  }
}
