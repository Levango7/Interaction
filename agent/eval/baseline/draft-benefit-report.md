# 草稿收益评测报告（PR-022 第三刀后续）

- 生成时间：2026-12-14T04:59:51.445Z
- 失败模式：`workspace_read` × `tool_failed`（count=3）
- 草稿：`avoid-workspace-read-tool-failed`（status=pending）
- approved 技能：`avoid-workspace-read-tool-failed`

| 臂 | 注入 | 工具调用 | 成功 | 失败 | 成功率 |
|---|---|---|---|---|---|
| 基线（无技能） | false | 3 | 0 | 3 | 0 |
| 技能（approved） | true | 1 | 1 | 0 | 1 |

- 成功率增量（收益代理）：`1`

诚实边界：收益由脚本化代理模型（BenefitProxyModel）度量，证明的是
「失败模式 → 草稿 → approve → 注入 → 行为改变」管线端到端连通且行为
改变方向与技能意图一致，**不是**真实模型收益；真实收益度量需真实模型腿。
