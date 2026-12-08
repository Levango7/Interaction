# 评估更正：两处结论被代码事实推翻（2026-12-08）

> **性质**：对 `docs/prism/REVIEW-OPEN-SOURCE-2026-12-08.md`（PR #32 已合并）的**更正**，不改写历史快照正文，只追加更正块并在正文标注。
> **触发**：只读复核发现两处结论已过期。

## 更正 1（上下文工程）

| 项 | 原快照 | 更正后 |
|---|---|---|
| 前端显示真实数值 | ⛔ 未接（PR-002 判据④） | ✅ **已交付**：界面线 12-04 交付上下文容量面板 |

**证据**（【读码】）：
- `agent/web/src/components/Composer.tsx:588-650` 上下文容量弹层：估算 token / 预算 / 百分比 / 四类明细 / 条数 / 装配 20·40·80；模型返回 usage 时显示 in/out（`:670-676`）。
- `agent/web/src/lib/useAgent.ts:599-601 loadContextUsage` → `agent/web/src/lib/api.ts:227-231 getContextUsage` → `GET /api/sessions/:id/context`。
- `agent/web/src/lib/types.ts:32-37 UsageSnapshot`（含 `inputTokens` / `outputTokens`）。

**仍缺**：设置页「用量统计」（`SettingsView.tsx:496` 标「未接入」）——这是 toC 成本可见性的集中入口，`usage.updated` + `/context` 数据源已具备，只差接通。

**影响**：原「P0 前端未接真实数值」降级为 **P1 设置页用量统计接通**；PR-002 判据 ④ 视为已满足。

## 更正 2（前端响应式）

| 项 | 原快照 | 更正后 |
|---|---|---|
| 媒体查询数量 | 「仅 3 处」 | **10+ 处**（`styles.css` 10 + `agent-ui.css` 7） |
| 响应式模型 | 「刚起步」 | **有模型、无纪律**：双抽屉（≤900 侧栏 / ≤1240 右栏）+ `useIsMobile`（≤760），但断点未登记、无门禁、无响应式测试 |

**证据**（【读码】）：`App.tsx:73,77,99,101`（命令式 900/1240）、`TasksView.tsx:38-53`（`matchMedia ≤760`）、`styles.css` / `agent-ui.css` 媒体查询。

**影响**：结论不变（响应式仍是缺口），但定性从「刚起步」更正为「**有模型但无纪律**」。展开见 `RESPONSIVE-AUDIT-2026-12-08.md`。

## 边界

- 仅更正文档结论，不改任何代码、契约、状态源。
- 两处更正均已同步标注在 `REVIEW-OPEN-SOURCE-2026-12-08.md` 顶部更正块与正文对应行。
