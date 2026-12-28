# Prism Agent 前端重做（UI-0）

> 日期：2026-12-26  
> 触发：用户明确「这个产品做得失败，希望搞清楚我的需求，重新做它的前端，前端做得太烂了」。  
> 范围：保留本地内核、HTTP/SSE 契约、审批边界、本地优先与 Key 安全，不新增服务端能力；重写 `agent/web` 的用户界面。  
> 分支：`feat/prism-ui-rebuild`（隔离 worktree，基于包含 P2 批次的 main）。

## 1. 这次要解决的不是“换皮”

旧前端把内核能力直接摊成了界面结构：

- 一级导航有 8 个入口（对话、会话历史、任务、定时任务、插件·技能·MCP、资料库、记忆·笔记、远程连接），最近会话反而要从对话标题旁的菜单找；
- 首屏先让用户理解「本地内核 / 工作区 / 项目 / 0 个任务」这些实现术语；
- 用户消息、工具结果、审批和最终答案散落在不同气泡/面板，工作过程像日志而不像一次可放心委托的任务；
- 右栏和输入区顶部同时常驻工作面板、功能面板、终端、范围、模式、工作区、审批策略、上下文、模型等入口；
- 深色渐变、磨砂、大量胶囊和强调色叠在一起，层级不清，和成熟的桌面 AI 产品不在一个品质档位。

用户确认后的需求定义：

| 维度 | 结论 |
|---|---|
| 第一目标用户 | 普通个人用户优先，同时保留开发者能力（放进高级入口） |
| 核心体验 | 对话指令 → 任务执行现场 → 结果 |
| 重做边界 | 保留内核/API，重写 `agent/web` 全部界面（含桌面内嵌页面） |
| 最不满意 | 像工程后台、概念太多、第一眼不知道能干什么、对话与过程割裂、视觉和交互不像成品、核心链路不完整 |
| 参照 | Codex、Qoder、DeepSeek Harness Desktop、Claude Desktop、ZCode |

## 2. Design Read（设计判断）

```yaml
artifact: desktop-class local AI agent client (Electron shell + browser)
audience: ordinary personal users first; developers via opt-in advanced mode
visual-language: quiet editorial ink-and-paper, warm neutral surfaces, one restrained accent, crisp typographic hierarchy
mode: overhaul
visual-variance: 4
motion-intensity: 2
information-density: 4
asset-dependence: 4
brand-fidelity: 7
```

**四条设计原则**

1. **一张桌面，一条主线。** 侧栏负责「找到对话 / 继续对话」，主区只负责当前一件事；二级能力从属于工作，而不是与对话抢注意力。
2. **用户语言优先，技术语言按需展开。** 默认讲「Prism 想写入一个文件」「等待你的许可」「整理后的清单」，原始工具名、参数、会话 ID 收进「技术细节」。
3. **执行过程要可信地可见。** 工具调用合并成可展开的「执行过程」；计划有完成度、当前步骤；权限卡在动手前挡住；改动文件只从真实工具结果派生，不伪造交付物。
4. **本地优先是感受，不只是架构。** 侧栏常驻「只在这台电脑上」的克制说明，权限卡解释拒绝后的结果，强调“写操作前会问你”。

## 3. 信息架构：从 8 个平级入口到 1 个主线

| 旧 | 新 |
|---|---|
| 8 项主导航 + 项目列表 + 工作区选择 + 最近任务，全部挤在侧栏 | **新对话 + 搜索 + 最近对话** 是侧栏唯一主线；下方仅保留 **任务 / 资料 / 自动化** 三个工作入口 |
| 会话历史藏在顶部横栏/标题菜单 | 最近对话直接可见；「全部对话」进入完整历史与归档 |
| 资料库、记忆·笔记 两个一级项 | 合并为 **资料**，页内用「文件 / 记忆与笔记」分段切换 |
| 插件·技能·MCP / 远程连接 / 项目与工作区 永远占位 | 收进 **更多 → 开发者模式**；普通用户默认不见，能力不删除 |
| 顶栏「终端 / 工作面板 / 功能面板」三个常驻按钮 | 顶栏只保留上下文标题、当前工作区、**执行现场**（仅在有对话时出现）、搜索与设置 |
| 每个对话右栏固定 360px | 右栏默认收起；点「执行现场」按需打开，窄屏为抽屉；待确认操作另有独立提醒 |
| 输入区上下一共十余个控件 | 收起范围切换等开发者控件；输入区保留「任务上下文 + 发送」两行主次，其余在弹出/高级模式中 |

### 首次打开（空对话）

首屏只回答三个问题：这是谁、能帮我干什么、怎么开始。

- 一个清晰的问候标题与一句承诺；
- 中央是同一个 Composer（带当前工作区/模式/模型/审批策略的轻量入口）；
- 四个从意图出发的建议卡（读懂文件夹、拆解目标、起草文档、给三个方案）；
- 底部一行本地与许可承诺；最近对话可在侧栏或下方小胶囊继续。

### 对话中（核心主线）

1. 用户消息是右侧克制气泡；助手是左侧正文排版，无重气泡、无技术头像；
2. 一行计划摘要始终可读（进度、当前步骤）；完整步骤在「执行现场」；
3. 连续工具结果折叠为「执行过程已完成 · N 步」，展开可逐项看摘要/详情，失败会显式标记；
4. 运行中显示实时 activity；页面只在原本接近底部时自动跟随，不打断向上阅读；
5. 审批卡出现在对话中、Composer 之上，一次只讲清“想做什么 + 目标 + 风险 + 允许/拒绝”；风险档仍只读取后端 `tools[].modes`，前端不重算；
6. 「执行现场」按需展开：正在发生、计划步骤、本对话真正改过的文件、默认折叠的技术信息与本次估算花费；
7. 结束后花费用「本次花费估算 / 以实际账单为准」保留，不与累计用量混为一谈；
8. 可续跑的失败/取消仍在对话顶部给出「继续运行」，不会因为技术故障丢失上下文。

### 高级模式

点击侧栏「更多 → 开发者模式」后：

- 出现「项目与文件夹 / 扩展与工具 / 远程连接」入口；
- Composer 显示「本地 / 云端仓库」范围切换；
- 其余界面不增加噪音。设置值保存在本地 `localStorage`（`prism.advanced.v1`）。

## 4. 视觉系统

**基调**：温暖纸感的中性底色 + 深墨文字 + 低饱和的品牌琥珀作为唯一强调色。亮/暗两套均以内容层级为主，不依赖渐变、玻璃或彩色发光。

| Token | 亮色 | 暗色 |
|---|---|---|
| `--p-bg` | `#f8f7f3` | `#141615` |
| `--p-sidebar` | `#f2f0ea` | `#101312` |
| `--p-surface` | `#ffffff` | `#1c1f1d` |
| `--p-text` | `#23221e` | `#f0ede4` |
| `--p-text-2` | `#615d54` | `#b1ada3` |
| `--p-line` | `#e8e4db` | `#292e2a` |
| `--p-ink`（主按钮） | `#26251f` | `#eeebe2` |
| `--p-accent`（琥珀默认） | `#a25d27` | `#e3a065` |

- 字体：沿用系统可用的 UI 字体栈（中文优先 Microsoft YaHei UI/系统字体），不引入外链字体；正文 14.5px / 1.75，页面标题 27–42px，紧凑行距。
- 间距：4px 基准，常用 6/8/10/12/14/18/24/34；主对话列 820px，首页 880px，右栏 348px，侧栏 264px（可折叠为 66px 图标轨）。
- 圆角：卡片 12–16px，输入器 19px，按钮 9–11px，气泡 17px；同一层级的圆角不混用。
- 阴影：仅 3 档低强度（卡片细影、输入器、浮层）；暗色下靠边框与表面层级而非重阴影。
- 动效：120–190ms 的 hover/展开与输入状态；运行指示用 3 点呼吸；遵守 `prefers-reduced-motion` 与 `theme.motion=reduced`。
- 可访问性：语义按钮/heading/log/status，键盘焦点环，Dialog 焦点陷阱与焦点归还，Esc 关闭浮层，Ctrl+K 搜索，Ctrl+N 新对话；移动端 44px 触控最小目标（关键按钮视觉 34–40px，带 pad）。

## 5. 代码落点（都在本 PR）

| 文件 | 职责 |
|---|---|
| `agent/web/src/App.tsx` | 新入口，指向 `ui/PrismApp`；旧壳不再挂载 |
| `agent/web/src/ui/PrismApp.tsx` | 壳层状态、视图开关、键盘快捷键、高级模式、搜索/设置挂载 |
| `agent/web/src/ui/Sidebar.tsx` | 新对话/搜索/最近对话/工作台导航/更多菜单/隐私声明/折叠态 |
| `agent/web/src/ui/Header.tsx` | 工作区切换、当前对话标题/重命名、执行现场入口与待确认提醒 |
| `agent/web/src/ui/Home.tsx` | 空对话首屏：意图标题、建议卡、继续上次、信任说明 |
| `agent/web/src/ui/ChatView.tsx` | 对话页、滚动跟随、错误/续跑提示、审批区、Composer 停靠 |
| `agent/web/src/ui/Conversation.tsx` | 用户/助手排版、Markdown、工具折叠组、计划摘要、运行状态、费用 |
| `agent/web/src/ui/PermissionCard.tsx` | 用户语言审批卡（风险来自后端 modes；防止重复提交） |
| `agent/web/src/ui/RightRail.tsx` | 执行现场：实时状态、计划、真实文件改动、技术信息 |
| `agent/web/src/ui/SearchDialog.tsx` | Ctrl+K 统一搜索对话/任务/项目与快捷操作 |
| `agent/web/src/ui/derive.ts` | 时间线折叠、工具摘要、文件改动/计划进度等纯派生 |
| `agent/web/src/ui/ui.css` | 新设计系统、全部 `pr-*` 组件、响应式、主题桥接 |
| `agent/web/src/components/SettingsView.tsx` | 设置中心第二阶段重排：首屏主项 + `更多` 折叠、页面说明、搜索/面板回退；保留全部 P2-A/B/C 功能逻辑 |
| `agent/web/src/components/SchedulesView.tsx` | 自动化页面重做：常用时间预设、自定义 Cron 折叠、两栏「新计划 / 已有计划」与通俗文案 |
| `agent/web/src/main.tsx` | 在旧视图样式之后加载新设计系统，确保旧功能视图也继承新 tokens |
| `scripts/agent-browser-e2e.mjs` | 真浏览器冒烟更新为新信息架构（主入口、开发者入口、设置、E2E 发送） |
| `agent/web/tests/redesign.test.tsx` | 新组件/派生行为单测 |

**明确未改**：`lib/api.ts`、`lib/desktop.ts`、`lib/useAgent.ts`、`lib/types.ts`、`server/**`、`desktop/**`。前端仍走同一套 HTTP/SSE 事件与桌面桥。P2-A/B/C 的模型 profile、更新检查、导出能力都在设置里继续工作。

## 6. 验收证据

本机以 Node 26.15.0 执行（均在隔离 worktree）：

- `tsc --noEmit`（web）：通过。
- `vitest run`：**37 个测试文件、251 个测试通过**（新增 redesign 测试与设置折叠回归测试；原集成测试只更新新 UI 的文案/导航定位，没有弱化断言）。
- `vite build`：通过（仅既有 chunk 体积 warning）。
- 真 Chrome E2E：`scripts/agent-browser-e2e.mjs` 在本机重新构建产物后执行并 **PASS**；覆盖主入口/开发者入口/设置/真内核 + 假 OpenAI SSE 发送回复、1440×900 与 390×844 无横向溢出、无 console error/未捕获异常。
- 视觉检查（本机 Chrome headless，真实内核 + 本地 mock SSE；截图存于工作区 `_tmp/prism-ui/`）：
  - 1440×900 深色：首页、任务、资料、设置、对话、执行现场；
  - 1440×900 亮色：首页、对话、执行现场；
  - 390×844：对话与移动侧栏；
  - 共 13 张截图步骤，所有步骤 `overflow=0`、`consoleErrors=[]`。

## 7. UI-1 补齐：设置中心与全部二级界面

第一轮 PR #135 交付了主线，但设置页内部与二级视图仍是旧排布。本轮（`feat/prism-ui-phase2`）把这些界面收进同一系统：

### 设置中心
- 每个设置页首屏只展示最常用的 4–5 项：通用（用户、外观、主题、发送键）、功能（入口与可用能力）、Agent（模型、工具、插件、技能、MCP）、工作空间（当前/切换/新建工作区/新建项目）、数据（用量、本地文件、备份导出、版本更新）。
- 其余字体、排版、动效、未接入能力全部收进 **可展开的「更多…」**；未接入项只在展开后的区域出现一次，不再在默认页重复两张占位卡。
- 每页增加一句通俗说明（“偏好只保存在这台电脑上”“备份文件不包含密钥”等）；用量/版本面板有明确返回数据页的入口。
- 工作区表单从一行塞 4 个控件改成标签在上、控件在下的清晰布局；备份导出、用量统计、版本更新、模型 profile、桌面更新检查仍沿用原逻辑与接口。
- 测试：既有 55 条设置测试全部保留，新增 1 条“更多选项默认收起、展开可用”的回归测试。

### 自动化
- 改为「让 Prism 到点主动开工」的普通用户文案，说明会在所选对话内开始执行、沿用该对话审批策略、仅在 Prism 运行时触发。
- 默认显示 4 个常用时间预设（每分钟 / 每天 / 工作日 / 每周一）；原始 Cron 输入收进「自定义时间（Cron）」折叠，保留 UTC 校验和下次触发预览。
- 两栏布局：左侧新计划（对话 → 时间 → 做什么 → 添加），右侧已有计划列表。无计划时显示友好空状态；计划卡保留启用/暂停/删除与关联会话信息。

### 其他二级界面
- **项目与文件夹**：卡片、工作区条目、输入与主按钮统一为新 surfaces/ink 按钮，去掉橙色渐变。
- **扩展与工具 / 记忆与笔记**：统一 tab、分区卡片、行内信息层级与主次字号，长工具列表保持可读。
- **资料**：文件列表变成一张带边框的清单卡，路径、文件图标和类型层级更轻。
- **远程连接**：去掉旧渐变，使用与设置一致的说明卡与本地优先标签，诚实保持“未接入”状态。
- **用量统计 / 全部对话 / 任务**：按钮与卡片接入新 tokens（黑主按钮、纸感白卡片），无旧橙色主按钮残留。
- 改动集中在 `agent/web/src/ui/ui.css` 的二级页段与 `SchedulesView.tsx`；其它二级组件只修改样式，不改变数据逻辑与 API。

### UI-1 验收
- `tsc --noEmit` + `tsc -p tsconfig.test.json`：通过。
- web 全量测试：**37 files / 251 tests 通过**。
- 官方真 Chrome E2E 再跑 **PASS**：主入口、开发者入口、设置、发送回复、1440×900 / 390×844 无横向溢出、无 console error。
- Chrome headless 截图（真内核 + mock SSE）：浅色 15 步（20–34），另跑深色同序列；覆盖首页（高级模式）、任务、资料、记忆、项目、扩展、自动化、远程、历史、设置五页、设置展开更多、设置 390×844。全部 `overflow=0`、`consoleErrors=[]`；深浅主题无对比度失败。

已知边界：默认安装的 Prism 入口、首页与主线仍未改变 API/审批/本地边界；开发者模式中的工具列表仍展示内核真实工具名和说明（面向开发者的原始信息，没有做面向消费者的翻译层）。所有二级页面都已完成视觉与信息层级重做，设置/自动化内部交互亦已重排；未新增后端能力（例如云端同步、工具执行取消等）。

## 8. UI-2：真实模型任务验收 + 结果可直接打开

这一轮不再用假模型证明“流程看起来对”，而是真实模型 + 真内核 + 真 Chrome，从读资料走到结果文件，再把结果打开。

### 真实任务验收

环境：本机已配置的 OpenAI 兼容网关 `http://127.0.0.1:3425/v1`，模型 `auto/flint-v1.1:free`（`/api/health` 返回 `demo:false`）；临时数据库与临时工作区；Chrome headless 1440×900。

步骤与结果：

1. 工作区预置 `notes/brief.md`（发布日期 2026-12-30、负责人 林舟、风险「支付回归尚未完成」）。
2. 在首页输入真实任务：“请先读取 notes/brief.md，然后把它整理成一份不超过 120 字的发布摘要，写入 notes/summary.md。完成后告诉我写好的文件路径。”
3. 模型先调用 `workspace_read`，随后发起 `workspace_write`；审批卡真实出现：标题“Prism 想写入一个文件”、目标 `notes/summary.md`、可读预览和「允许执行 / 拒绝」。
4. 点「允许执行」后，内核将摘要写入 `notes/summary.md`（真实文件落盘；两次跑分别 43 与 45 字，内容包含来源中的日期/负责人/风险）。
5. 最终回答渲染后，对话末尾出现「本次产出 · 文件已写好，可以直接打开」文件卡（`summary.md` / `notes`）；点击打开只读预览，成功读到 109 B 内容，关闭后无残留。
6. 整轮 `approvalCount=1`，无未捕获异常 / console.error；真实运行约 35–55 秒。

临时验收材料在本地工作区 `_tmp/prism-real-task/`（`run1.log`、`run3.log`、`approval-1.png`、`final.png`、`preview.png`、`sessions.json`），不随仓库提交。

### 这轮发现并修掉的真实 bug

- Windows 下工具结果的文件路径是 `notes\\summary.md`，此前 `deriveFileTouches` 只按 `/` 处理，导致「本次产出」把整条 `notes\\summary.md` 当成文件名、目录显示成“工作区根目录”；同时文件列表接口返回的反斜杠路径让资料库的父目录逻辑在嵌套目录下失效。
- 修复：工具结果派生和服务器文件列表/预览统一输出 POSIX `/` 路径；`DeliveryStrip`/资料库/执行现场共用同一套归一化路径。新增 `notes\\summary.md` 回归 fixture。

### 结果可打开：只读文件预览

新增强制只读的 `GET /api/workspaces/:id/file?path=...`（不触碰内核/审批实现）：

- 复用 `resolveReadable` 防越界/符号链接逃逸，复用 `isSensitivePath` 拒绝 `.env`、`.ssh`、密钥等敏感文件，目录/二进制/超过 200 KB 均拒绝；
- 与 Agent `workspace_read` 同一边界与大小上限；只返回 `{path,size,content}`，不触发工具、不审批、不写库、不改文件；
- 新增 `agent/server/src/workspace-preview.ts` 与 3 条单测（正常/越界与敏感/二进制与过大）。

前端复用同一个 `FilePreviewDialog`：

- **对话末尾「本次产出」**：成功 `workspace_write/edit/move`（排除已删除）的文件卡，直接点开；位于最终回答下方，不再需要用户先打开执行现场；
- **执行现场**：文件改动行变为可点按钮，打开同一预览；删除项保持静态不可点；
- **资料库**：文件行从静态文本改为可点击预览，目录仍可进入，并更新说明文案（不再写“预览尚未接入”）；
- 预览弹层：文件名 + 相对路径 + 大小、等宽正文、`复制完整路径`、Esc/点击遮罩/关闭按钮关闭、失败原因中文化；窄屏 640px 以下自适应；全部使用现有设计 tokens，深/浅主题一致。

### UI-2 验收

- web：`tsc --noEmit`、`tsc -p tsconfig.test.json` 通过；**38 个测试文件 / 254 个测试通过**（新增 file-preview 3 条 + library 更新为可预览）。
- server：typecheck 通过；**454 个测试，453 pass / 1 skip / 0 fail**（新增 3 条 preview 测试）。
- 真实模型端到端：PASS（上文 6 步 + 预览打开关闭）；官方 mock E2E 重新构建后 **PASS**（入口切换、设置、发送回复、1440×900/390×844 无溢出、无 console error）。
- `npm run lint`：0 errors / 6 个既有 warning（预算 8）；`npm run lint:agent-breakpoints`：63 文件 / 33 处全部登记。
- `vite build`（含 server 构建）通过；仅既有 chunk >500 kB warning。

### 仍未做 / 边界

- 本轮没有改模型/内核/审批/会话协议；只增加了前端只读预览接口，属于加法。
- “在文件夹中显示”尚未接桌面 IPC；目前通过预览弹层展示完整工作区路径并支持复制完整路径来定位。
- 真实模型验收覆盖了“允许”路径与成功写入；拒绝/失败/取消的真实模型覆盖留作下一轮 dogfood。

## 9. UI-3：拒绝 / 取消 / 续跑真实模型 dogfood + 桌面「在文件夹中显示」

### 拒绝写入

真实模型 `auto/flint-v1.1:free`，任务“请把这句话写入 notes/rejected.md…不要修改其他文件”。

- 审批卡出现（写入 `notes/rejected.md`、可读内容）；点击「拒绝」。`approvalCount=1`。
- 文件**始终未创建**（UI 每次轮询都检查文件系统 + 最终再检查）；运行正常收敛。
- 最终界面：工具组显示「执行过程已完成 1 步 · 1 步失败」，模型如实说明 `approval_rejected` 且文件没有创建。
- 日志 / 截图：`_tmp/prism-reject-resume/reject.log`、`reject-approval-1.png`、`rejected-final.png`。

### 取消 → 继续运行

真实模型，任务为只读总结 6 份资料（要求 300 字左右）；运行开始后点击停止：

- 停止后出现「上次运行已取消，可以从停下的地方继续。」与「继续运行」按钮；本轮在模型尚未产出最终回答时取消（`assistantCount=0`）。
- 点击「继续运行」后，同一会话从断点继续，最终 `status=idle`、出现新的最终回答（`assistantCount 0 -> 1`），未发生 console error；整轮约 53.5 秒。
- 最终回复正确列出 P01–P06 与负责人，并如实说明资料正文是占位内容、无具体影响。
- 日志 / 截图：`_tmp/prism-reject-resume/cancel.log`、`cancelled.png`、`resumed-final.png`。

两条路径**没有暴露新的应用缺陷**（第一次取消脚本超时是脚本对“运行中”的判定过窄，改为接受“Agent 正在思考”后通过；已记录，不属于产品改动）。UI-2 已补的预览在这轮仍工作正常。

### 桌面「在文件夹中显示」

在 Electron 宿主上补了受限 IPC：

- `desktop/lib/reveal-path.js`：只接受工作区根 + 相对路径；`realpathSync` 解析根与目标，确认目标在根内、不是绝对路径、不是跨符号链接逃逸、是真实普通文件；通过后才调用 `shell.showItemInFolder`，失败返回 `{ok:false,message}`。
- `desktop/main.js`：`prism:reveal-file` 先走 `assertTrustedSender`，再交给 `revealTarget`；`preload.js` 暴露最小 `revealFile(root, relativePath)`；`agent/web/src/lib/desktop.ts` 增类型。
- `FilePreviewDialog`：仅在 `desktopApi()` 存在时显示「在文件夹中显示 / 已在文件夹中显示」，失败时在弹层显示错误；浏览器态仍只有复制完整路径；所有原有只读预览逻辑不变。
- 单测：`desktop/tests/reveal-path.test.cjs` 3 条全部通过（正常调用、越界/绝对路径/缺失/目录拒绝、host 不可用）；`file-preview.test.tsx` 新增桌面显隐与调用参数断言（4 条通过）。

验证边界：本轮用真实 Chrome 做了真实模型浏览器验收；桌面侧通过 helper 单测 + 渲染层单测验证，没有重新打包 Windows 安装包或启动 Electron 真窗口验收（此前已暂停桌面重打包线）。因此「在文件夹中显示」在打包版里的实际观感仍需下次桌面打包后确认。

### UI-3 验收

- web：typecheck 双份通过；**38 files / 255 tests pass**（file-preview 4 条）。
- server：无改动（沿用上一轮 454 tests：453 pass / 1 skip）。
- desktop helper：node test **3 pass**；`node --check` main/preload/reveal-path 通过。
- 官方 mock E2E（重新构建后）：**PASS**。
- `npm run lint`（agent）：0 errors / 6 既有 warnings（预算 8）；breakpoints 63 文件 / 33 处全部登记。
- 真实模型 dogfood：拒绝写入 PASS；取消 → 继续运行 → final PASS。

## 10. UI-4：Windows 桌面端重新打包 + 真实 Electron 窗口验收

坐标：main `fd226c77`（已含 UI-2 预览与 UI-3 的桌面「在文件夹中显示」）。

### 打包结果

从当前 main 执行 `desktop/scripts/prebuild.mjs`（构建 kernel/web → 单文件 kernel 1208 KB、web 拷贝进 `desktop/web/dist`），再用 electron-builder **26.18.0** / Electron **44.13.3** 构建 Windows x64：

| 产物（`desktop/dist/`） | 字节 | SHA-256 |
|---|---:|---|
| `PrismAgent-0.1.0-x64-setup.exe` | 121,100,878 | `CF26FA18E3625D98D31110530DD423E4237633A893815CC4989B0EE086825E4D` |
| `PrismAgent-0.1.0-x64-portable.exe` | 110,007,447 | `EE1957E47FFA65E9076A922DEC2AAC6D3AE48D0B6782457DFED062AAF871F587` |
| `desktop/dist/win-unpacked/Prism Agent.exe` | 247,886,336 | 用于真窗口验收（同次构建） |

未配置代码签名证书，electron-builder 日志为 `no code signing certificate configured, signing is skipped`；Windows 可能出现 SmartScreen 未签名提示。安装器未在本机覆盖用户已安装版本，真窗口验收使用同次构建的 `win-unpacked`。同期 W0 基于 `fd226c77` 已对上一份构建完成 NSIS 静默安装 → 启动新 UI → 静默卸载验证（报告 `docs/prism/WIN-REPACK-20261227.md`）；本节的 hash 是包含本次文案修复后的最新产物。

### 真窗口验收（真实模型 + 真实 Explorer）

新增手动脚本 `scripts/agent-desktop-e2e.mjs`：用 `--user-data-dir=<临时目录>` 启动打包后的 `Prism Agent.exe`（Electron 在 Windows 上忽略 APPDATA 环境变量，必须用该 switch 隔离；不碰用户数据），连上页面 CDP 后用桌面 IPC 写入测试模型配置（本机网关 + `auto/flint-v1.1:free`），真实流程：

1. 临时工作区预置 `notes/brief.md` → 首页发送“读取 brief → 120 字内摘要 → 写入 notes/summary.md”。
2. 真实模型先 `workspace_read`；出现写入审批卡（目标 `notes/summary.md` + 可读预览），点击「允许执行」。
3. `notes/summary.md` 真落盘（112 字节，含 2026-12-30 / 林舟 / 支付回归尚未完成）；「本次产出」卡片出现。
4. 点卡片打开预览 → 正文正确显示；桌面专属按钮「在文件夹中显示」存在。
5. 点击该按钮 → 按钮变为「已在文件夹中显示」；`Shell.Application.Windows()` 从 **1**（上次验证遗留）变 **2**，新窗口路径包含本次隔离工作区的 `notes` 目录 → 证明 `shell.showItemInFolder` 真被调用；随后关闭了本次测试打开的两个临时 Explorer 窗口（验证后计数 0）。
6. 页面无未捕获异常 / console.error。

### 桌面真窗口又抓到一个小 bug（已修）

第一次真窗口运行时，文件已经写入、工具已成功，但模型还在收尾最终回答，`DeliverableStrip` 因 `running=true` 把标题显示成「正在写入文件…」。这会让用户误以为文件还没写完。

修复：移除 `DeliverableStrip` 的 `running` 分支与 prop（能进入本次产出的都是已成功的工具结果），标题固定为「文件已写好，可以直接打开」；`ChatView` 与测试同步。重新 prebuild + electron-builder 后再次跑通上述桌面 E2E，并新增断言：产生卡片时标题必须是「文件已写好，可以直接打开」。

### UI-4 验收

- `desktop/scripts/prebuild.mjs` + electron-builder：5 项产物全部成功（win-unpacked / setup / portable / blockmap 等）。
- `scripts/agent-desktop-e2e.mjs`：**PASS**，真实模型读取 → 审批 → 写文件 → 预览 → 在文件夹中显示；Explorer 窗口数 1 → 2（路径匹配隔离工作区）。
- web：`tsc --noEmit`、`tsc -p tsconfig.test.json` 通过；全量 **38 files / 255 tests pass**（file-preview 4 条）；官方 mock E2E 在重建后的 bundle 上 **PASS**。
- `npm run lint`（agent）：0 errors / 6 既有 warnings；breakpoints 63 文件 / 33 处全部登记。
- 验收材料：`_tmp/prism-win-desktop/desktop-e2e.log`、`desktop-result.png`、`desktop-preview.png`、`desktop-revealed.png`、`builder-final.log`。

### 边界 / 未做

- 尚未设计代码签名与自动更新发布，安装器只是本机构建产物，不是可公开发布的签名版本。
- 未执行安装器覆盖现有安装，也未在全新 Windows 用户机器上走 GUI 安装向导；如需发布，下一轮应做干净用户安装/升级/卸载与 SmartScreen 检查。
- 旧 CSS 清理与最终视觉回归仍待下一步单独做。

## 11. UI-5：遗留 CSS 清理与最终视觉回归

### 清理方法

不按文件名/年代猜，而是用生产 bundle 做证据：

1. `vite build` 产出压缩后的 `agent/web/dist/assets/index-*.js` + `index.html`；
2. 用 PostCSS 解析 4 个样式表，取出每条规则/每个 selector 的 class token；
3. 只保留在 bundle 中真实出现的 token；对已知动态拼接 whitelist：`status-*`（TasksView/SessionHistoryView 等）、`swatch-*`（SettingsView）、`is-pending/is-running/is-done/is-failed`（RightRail `"is-" + step.status`）；
4. 整条 selector 只有 dead class → 删规则；selector 列表混合 → 只删 dead selector、保留 live selector（7 条规则做了部分保留）；清空后的 `@media`/`@supports` 自动删除（5 个）；
5. 删除清理后无引用的 2 个 keyframes（`spin`、`pulse`）。不删除被主题对比度测试/主题层仍在使用的 CSS variables。

### 结果

| 文件 | 清理前 | 清理后 | 变化 |
|---|---:|---:|---:|
| `styles.css` | 59,495 B / 2,828 行 | 27,551 B / 1,260 行 | -53.7% / 删 240 条规则 |
| `agent-ui.css` | 48,376 B / 2,304 行 | 41,039 B / 1,936 行 | -15.2% / 删 58 条规则 |
| `theme.css` | 24,642 B / 947 行 | 18,518 B / 653 行 | -24.9% / 删 54 条规则 |
| `ui/ui.css` | 113,133 B / 5,103 行 | 112,956 B / 5,096 行 | 只删 6 个 dead selector（如 `.is-stop`、旧 view-host card 名） |
| **源 CSS 合计** | **245,646 B / 11,182 行** | **200,064 B / 8,945 行** | **-18.6% / -2,237 行** |

- 合计删除 **352 条**完全 dead 的规则、**385 个** dead selector（含部分保留的 7 条中的 dead 分支）、5 个空 at-rule、2 个 keyframes。
- 生产 CSS bundle：**193,135 B → 156,473 B（-36,662 B，-19.0%）**；JS bundle 不变（579,747 B）。
- 已删的是当前 `PrismApp` 不再渲染的旧壳/旧页样式：旧 `.app/.sidebar/.inspector` 布局、`.topbar`、`.boot-screen/.boot-orbit`、旧 `.timeline/.message/.user-message/.assistant-body`、旧 `.tool-card`、旧 `.approval-card`、`.command-panel`、旧 `.suggestion/.side-nav-item/.side-row` 等。
- **保留**仍被二级页挂载使用的旧基础/组件（`SettingsView`、`Composer`、`TasksView`、`SchedulesView`、`LibraryView`、`MemoryView`、`ProjectsView`、`RemoteView`、`ExtensionsView`、`SessionHistoryView`、`UtilityPanel`）以及 `styles.css` 的设计变量、`theme.css` 全主题覆盖、`ui.css` 新壳样式。没有改 TSX 逻辑/API/后端。

### 最终视觉回归（改动前 vs 改动后，同 harness 同 mock）

用上一轮视觉脚本的对偶版本：同一套 mock SSE 模型、同流程遍历页面，分别对 **清理前 worktree**（main `ee317363` 的 `agent` 产物）和 **清理后** 跑两遍；每个主题 18 张：首页、对话流、任务、资料、自动化、记忆与笔记、项目与文件夹、扩展与工具、远程连接、全部对话、设置（常规/展开更多/功能/Agent/工作空间/数据）、设置移动端 390×844、对话移动端 390×844。

- 全部 36 张截图 `overflow = 0`、`consoleErrors` 为空；
- 像素对比：**31/36 完全一致**；4 张（两个主题的「项目与文件夹」和「设置-工作空间」）只在临时工作区随机后缀文字上有差异（`prism-ui-shot-<随机>.\\workspace`）；1 张（亮色「扩展与工具」）只差 2 个抗锯齿像素；没有布局/颜色/字号/间距回归；
- 深浅主题、桌面 1440×900 与移动端 390×844 都保持原有视觉。

验收材料（本地，未提交）：`_tmp/prism-css-final/visual-light/`、`visual-dark/`、`baseline-light/`、`baseline-dark/`、`vis-*.log`、`prism-css-final/` 下的 `vitest-all.log`、`e2e.log`。

### UI-5 验收

- web：typecheck 双份通过；**38 files / 255 tests pass**；vite build 通过（只剩余既有 chunk size warning）。
- 官方 mock E2E（重建后的 bundle）：**PASS**。
- `npm run lint`（agent）：0 errors / 6 既有 warnings（预算 8）；breakpoints 63 文件 / **28 处**全部登记（清理掉旧 CSS 里 5 个 media query，登记表随之减少）。
- 无 TSX / 测试 / API 改动；主题对比度、token 契约、所有现有单测保持通过。

## 12. UI-6：干净用户安装验收（NSIS + portable）

坐标：main `03956a31`（已含 UI-5 的 CSS 清理）。从该 main 重新 `prebuild` + electron-builder（Electron 44.13.3 / electron-builder 26.18.0 / Windows x64），未配置签名证书。

产物（`desktop/dist/`，生成物不入库）：

| 产物 | 字节 | SHA-256 |
|---|---:|---|
| `PrismAgent-0.1.0-x64-setup.exe` | 121,096,579 | `37E31D8375B0A39C7F6C48CA24155B51F68B090F744A19D95E526240E837D421` |
| `PrismAgent-0.1.0-x64-portable.exe` | 110,001,391 | `3E124ADD008DEBFA7D93B97D5888B699D66093D6501849AFA3F2BD4A22A53D56` |
| `win-unpacked/Prism Agent.exe` | 247,886,336 | — |

### 真实安装器（NSIS 静默）

1. `PrismAgent-0.1.0-x64-setup.exe /S /D=F:\wt\prism-clean-install\install-test` → **exit 0**；该目录为全新空目录，`Prism Agent.exe` 与 `Uninstall Prism Agent.exe` 落地。
2. 在同一安装目录再次运行安装器（覆盖安装/重装边界）→ **exit 0**，EXE 仍在；随后 `Uninstall Prism Agent.exe /S` → **exit 0**，等待轮询确认安装目录被删除（`Test-Path` 为 false）。
3. 再次全新安装 → 跑下面的真实流程 → 再次静默卸载 → exit 0、目录删除。

### 全新 user-data + 应用内 UI 配模型（安装版）

`scripts/agent-desktop-e2e.mjs` 这轮改为**不再用 IPC 写入模型配置**：启动安装后的 `Prism Agent.exe --user-data-dir=<临时目录>`（全新 user-data，不读取用户真实 `%APPDATA%`），首次进入首页看到「首次使用请先配置模型…」引导；通过真实 UI 完成：

1. 点「去配置模型」→ 进入设置「Agent → 模型配置」表单；
2. 填配置名称 `本地网关验收`、Base URL `http://127.0.0.1:3425/v1`、模型 `auto/flint-v1.1:free`、API Key（仅写入本次隔离 profile 的 safeStorage，随后临时目录清理）；
3. 点保存 → 内核重启并重新加载 → 首页不再显示演示内核提示；`bootstrap.needsModelSetup=false`、`model=auto/flint-v1.1:free`。
4. 工作区预置 `notes/brief.md`，真实模型流程：`workspace_read` → 审批卡（`notes/summary.md` + 内容预览）→ 点「允许执行」→ 文件真落盘（**156 B**）→ 本次产出卡 → 只读预览 →「在文件夹中显示」→ 按钮「已在文件夹中显示」。
5. `Shell.Application.Windows()` 计数 **2 → 3**，新窗口路径含本次隔离工作区的 `notes`；全程无 console.error；验证后关闭本次测试打开的 Explorer 窗口（仅保留用户原有 2 个窗口）。

### 便携版独立启动（portable）

同一个脚本、`PRISM_DESKTOP_EXE=desktop/dist/PrismAgent-0.1.0-x64-portable.exe`、另一份全新 `--user-data-dir`：独立解压启动 → 同样的 UI 首次配置模型 → 真实模型读→审批→写 `notes/summary.md`（**125 B**）→ 预览→在文件夹中显示（Explorer 计数 **3 → 4**，路径命中）→ **PASS**；之后关闭全部临时 Explorer 窗口、无残留应用进程。

验收材料（本地，未提交）：`_tmp/prism-clean-install/installed-e2e.log`、`portable-e2e.log`、`prebuild.log`、`builder.log`、`installed/`（`desktop-model-setup.png`、`desktop-approval.png`、`desktop-result.png`、`desktop-preview.png`、`desktop-revealed.png`）、`portable/`。

### 脚本变化与其他验证

- `scripts/agent-desktop-e2e.mjs`：模型配置改为应用内 Settings UI 填写并保存（覆盖 `PRISM_E2E_MODEL_BASE/MODEL_NAME/MODEL_KEY`），支持用 `PRISM_DESKTOP_EXE` 指向 unpacked / 安装版 / portable，`PRISM_DESKTOP_OUT` 指定截图与日志；清理旧的 APPDATA 误导文案。
- `node --check scripts/agent-desktop-e2e.mjs` 通过。
- 不涉及产品源码；web 38 files / 255 tests、server 454 等沿用 main，PR CI 全量回归。

### 边界 / 未做

- 这里的「干净用户」是**全新安装目录 + 全新隔离 `--user-data-dir`**（同一 Windows 账号），不是新建 Windows 账号或干净 VM；Windows 用户目录级首次启动权限/杀软提示未覆盖。
- 没有代码签名，安装器和便携版仍为未签名产物；SmartScreen 提示未做实测。
- 「升级」只验证了同版本安装器覆盖安装（exit 0），没有旧版本 → 新版本的真实跨版本升级夹具。
- 验证后已卸载并确认安装目录删除；未在真实用户 `%APPDATA%` 写入任何模型 Key。
