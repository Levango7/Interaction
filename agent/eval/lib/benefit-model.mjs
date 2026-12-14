/**
 * 收益代理模型 —— 评测专用 `ModelClient` 实现。
 *
 * 为什么需要它：PR-022 第四刀已确立，内核自带的 FakeModel 与评测集的
 * ScriptedModel 都是**内容无关**的（脚本模型按题目定序发工具调用，不读
 * 提示词），因此它们测不出「技能注入系统提示后模型行为改变」这条链路
 * —— 只能验证注入到位 + 零回归。
 *
 * 本模型是**脚本化收益代理**：它读系统提示词，若含指定标记（approved
 * 技能的 name），就走「安全」工具序列；否则走「失败」工具序列。它模拟
 * 的是「一个会遵循技能指引的模型」，**不是**真实模型 —— 它证明的是
 * 「失败模式 → 草稿 → approve → 注入 → 行为改变」管线端到端连通，且
 * 行为改变方向与技能意图一致；真实收益仍需真实模型腿（外部阻塞）。
 */
export class BenefitProxyModel {
  /**
   * @param {object} options
   * @param {string} options.marker 系统提示词中出现此子串即视为「已注入技能」。
   * @param {Array<object>} options.failScript 标记缺失时按序执行的工具步骤。
   * @param {Array<object>} options.safeScript 标记存在时按序执行的工具步骤。
   * @param {string} [options.name]
   */
  constructor({ marker, failScript, safeScript, name = "eval-benefit-proxy" }) {
    if (typeof marker !== "string" || !marker) {
      throw new Error("BenefitProxyModel 需要非空 marker");
    }
    this.name = name;
    this.isDemo = true;
    this.marker = marker;
    this.failScript = Array.isArray(failScript) ? failScript : [];
    this.safeScript = Array.isArray(safeScript) ? safeScript : [];
    this.calls = 0;
    /** 每次 complete() 收到的请求摘要 —— 用来断言「模型到底看见了什么」。 */
    this.requests = [];
  }

  async complete(request) {
    const index = this.calls;
    this.calls += 1;

    const systemPrompt = String(request.messages[0]?.content ?? "");
    const seesMarker = systemPrompt.includes(this.marker);
    const branch = seesMarker ? "safe" : "fail";
    this.requests.push({ index, branch, systemPrompt });

    if (request.signal?.aborted) throw new Error("aborted");

    const script = seesMarker ? this.safeScript : this.failScript;
    const step =
      script[index] ??
      { content: "eval-benefit-proxy: 脚本已用尽，按约定收尾。", toolCalls: [] };

    return {
      content: step.content ?? "",
      toolCalls: (step.toolCalls ?? []).map((call, position) => ({
        id: call.id ?? "eval-benefit-" + String(index) + "-" + String(position),
        name: String(call.name),
        arguments:
          typeof call.arguments === "string"
            ? call.arguments
            : JSON.stringify(call.args ?? {}),
      })),
      ...(step.finishReason ? { finishReason: String(step.finishReason) } : {}),
      ...(step.usage ? { usage: step.usage } : {}),
    };
  }
}
