# docs/README.md · 文档索引（三级）

> **Prism Agent 读者（2026-12-20 起）**：本页下面的 PRODUCT / ARCHITECTURE / DESIGN-SYSTEM / three-mode-spec 等只描述**旧 Agent 工坊**，其“唯一裁决依据”不适用于 Prism。新线请先读 [Prism 定位](prism/POSITIONING-toC.md)、[G1 决策](prism/DECISIONS-toC-G1.md)、[Prism 契约](prism/CONTRACT.md)（以及同目录 ROADMAP）。遇到冲突时，Prism 线以 `prism/` 下的文档与最新代码为准。

> **先看这张表再翻具体文档。** 30+ 份文档混着"活的契约"与"某天的快照"；按下面三级区分，
> 别把历史评估当现状，也别在历史文档里找现行规则。

## 判读规则（冲突时的优先级）

1. **`PRODUCT.md`** —— 为什么做、给谁做、不做什么（唯一裁决依据）。
2. **`DESIGN-SYSTEM.md` / `ARCHITECTURE.md` / `three-mode-spec.md`** —— 视觉、结构与三模式行为契约。
   三者边界：视觉 / 断点归 DESIGN-SYSTEM，分层归 ARCHITECTURE，模式行为与能力可达性归 three-mode-spec。
3. **`ui-standards.md` / `architecture-layers.md`** 等规范 —— 实现细节；与上一条冲突时以上一条为准。
4. **历史快照** —— 只供追溯"当时为什么这么定"，**不作为现状依据**；要看现状请读代码 / 跑门禁。
5. **需求状态只认 [`demand-ledger.md`](demand-ledger.md)** —— 其余文档里的"待办 / 待拍板"只作历史来源链接，不代表仍开着。

## 一、权威活文档（随代码更新，冲突以它们为准）

| 文档 | 说明 |
|---|---|
| [PRODUCT.md](PRODUCT.md) | 定位、用户、反目标、核心闭环、**三模式信息架构**、功能分层、设计原则、指标 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 分层契约、AppBridge、绑定覆盖率门禁、数据 schema |
| [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) | 令牌、断点、布局 v2、控件尺寸、浮层、三态、确认框 |
| [three-mode-spec.md](three-mode-spec.md) | Work / Code / Design 状态机、布局契约、能力可达性、断点矩阵、验收清单 |
| [ui-standards.md](ui-standards.md) | 实现细节与历史沿革（设计契约以 DESIGN-SYSTEM 为准） |

## 二、流程与台账（只追加）

| 文档 | 说明 |
|---|---|
| [agent-board.md](agent-board.md) | 并行会话占用公告板（**只追加**，最新在上；过期条目当没看见） |
| [audit-2026-10-06.md](audit-2026-10-06.md) | 审计台账（R-1…R-32，按批次续写；每条必须带实测命令+数字+分级） |
| [decisions/OPEN-DECISIONS.md](decisions/OPEN-DECISIONS.md) | 待拍板决策清单（只追加 + 就地关闭） |
| [demand-ledger.md](demand-ledger.md) | **需求与决策唯一状态源**（`DL-xxx`；OPEN / BLOCKED / USER-ACTION / CUT / OVERTURNED） |

## 三、规范 / 契约 / 指引（需要时查）

| 文档 | 说明 |
|---|---|
| [architecture-layers.md](architecture-layers.md) | 单文件架构分层（改结构前必读） |
| [product-scope.md](product-scope.md) | 产品边界与已移除功能清单（防"死 UI 回潮"） |
| [ai-tools.md](ai-tools.md) | AI 工具（function-calling）接口与 **29 个 Schema**（以 `src/ai-tools.js` 的 `TOOLS` 数组为准） |
| [prism/ROADMAP.md](prism/ROADMAP.md) | **Prism 转型收敛路线图**（活文档）：旧 29 工具逐条裁定「迁入内核 / 保留宿主 / 正式裁掉」+ 90 天 P0/P1 顺序与**可测判据**。**只管裁定与顺序，状态仍以 `demand-ledger.md` 为准** |
| [prism/CONTRACT.md](prism/CONTRACT.md) | **并行协作契约 + HTTP/SSE 接口冻结 + 工具契约 v2 提案**（活文档）：按文件分工与认领规则、端点/事件/环境变量清单、行为变更登记 |
| [prism/XINCHUANG-MATRIX.md](prism/XINCHUANG-MATRIX.md) | **信创实测矩阵**（活文档）：探针 `agent/scripts/xinchuang-probe.mjs` 的 10 项检测与**通过判据**、E1–E7 环境矩阵模板（数据待采集）、结果如何改变路线的预判表 |
| [prism/XINCHUANG-ENV-REQUEST.md](prism/XINCHUANG-ENV-REQUEST.md) | **信创环境申请与采集清单**（**可直接转发给客户方 / 信创整机厂商**）：机器清单、每台预装什么、现场三步操作、三种回传方式、安全边界承诺、FAQ、回执表 |
| [prism/XINCHUANG-ENV-CARD.html](prism/XINCHUANG-ENV-CARD.html) | 上一份的 **A4 一页打印版**（给现场工程师的操作卡 / 邮件附件） |
| [prism/COMPAT-ENV-REQUEST.en.md](prism/COMPAT-ENV-REQUEST.en.md) | **English** runtime-compatibility environment request（海外 / 英文环境用）：Ubuntu / Debian / RHEL / macOS / Windows 机器清单，与信创版**同一探针、同一判据** |
| [prism/COMPAT-ENV-CARD.en.html](prism/COMPAT-ENV-CARD.en.html) | 上一份的 **A4 one-page print edition** (English) |
| [prism/POSITIONING-toC.md](prism/POSITIONING-toC.md) | **定位备忘：Prism 是 toC 产品**（2026-12-02 确认）：确认了什么、**优先级怎么重排**（信创降为条件触发 / CLI·桌面壳·零配置上手升 P0 / 高并发改为明确边界）、对决策单 D1–D8 的修正、toC 特有的三个必答题 |
| [prism/CLOUD-WORKSPACE-AND-EXECUTOR.md](prism/CLOUD-WORKSPACE-AND-EXECUTOR.md) | **云端工作区与执行器设计与口径**（2026-12-07 定稿）：对标 Codex/Qoder/MiniMax Code/ZCode 的能力矩阵；D1–D8 决定（云端=本地镜像、不做远程执行/云沙箱、模型不碰 token、执行器随桌面打包默认关闭、pull 仅 ff、不自动 push）；PR-028/029 的接口与验收 |
| [../desktop/README.md](../desktop/README.md) | **Prism Agent 桌面版**（Electron 宿主）：架构、三步验证、**当前验证状态（哪些实测过、哪些没跑过）**、toC 用户路径、已知边界 |
| [cloud-sync-incremental-contract.md](cloud-sync-incremental-contract.md) | 云同步增量契约 |
| [oauth-login-design.md](oauth-login-design.md) | 第三方登录设计与回调契约 |
| [module-graph.md](module-graph.md) | 模块依赖图（由脚本生成，勿手改） |
| [pet-system.md](pet-system.md) | 萌宠子系统：立绘外置/回注、五官标定 |
| [verification-reliability.md](verification-reliability.md) | 验证可信度：哪些结论在什么条件下成立 |
| [integrations-verify.md](integrations-verify.md) | 集成能力的验收步骤 |
| [user-manual.md](user-manual.md) / [privacy-policy.md](privacy-policy.md) / [terms-of-service.md](terms-of-service.md) | 面向用户的说明与法务文本 |

## 四、规划与历史快照（**不再更新**，只供追溯）

| 文档 | 时间点 |
|---|---|
| [roadmap-2026Q4.md](roadmap-2026Q4.md) | 2026-10-03 编制 / 10-06 复核 |
| [iteration-plan.md](iteration-plan.md) | 2026-10-11 起 |
| [evaluation-product-2026-10-16.md](evaluation-product-2026-10-16.md) | 2026-10-16 产品评估 |
| [evaluation-agent-arch.md](evaluation-agent-arch.md) / [evaluation-conclusion.md](evaluation-conclusion.md) | Agent 架构评估快照 |
| [evaluation-test-coverage.md](evaluation-test-coverage.md) / [evaluation-multi-file-delivery.md](evaluation-multi-file-delivery.md) | 测试覆盖 / 多文件交付评估 |
| [qa-walkthrough.md](qa-walkthrough.md) | 某轮走查记录 |
| [control-matrix-audit.md](control-matrix-audit.md) / [backend-recovery-assessment.md](backend-recovery-assessment.md) | 控件矩阵 / 后端恢复评估 |
| [decoupling-plan.md](decoupling-plan.md) | 解耦计划（历史） |

> 为什么**没有**把历史文档挪进 `docs/archive/`：它们被 README 与台账交叉引用，移动会打断既有链接
> （2026-10-22 决策）。用这张索引做同一件事：**分级 + 判读规则**，零链接破坏。
