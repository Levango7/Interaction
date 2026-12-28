# 移动端小幅借鉴 HIG / Material 3（MOBILE-1，2026-12-29）

> 基线：origin/main `37ece18f`。分支 `feat/prism-mobile-hig`，worktree `F:\wt\prism-mobile-hig`。

## 来源与取舍

设计参考来自微信公众号文章《用 AI 做 UI，建议大家直接抄大厂的作业》：
<https://mp.weixin.qq.com/s/mW3wU2dCehv9TbrnVddvCg>。文章列出 Apple HIG、Material 3、Fluent 2、IBM Carbon 四套设计规范与示例图；本轮只借用了其中两个**设计模式**：

- **Apple HIG**：移动端底部标签栏，半透明毛玻璃底、当前项着色。
- **Material 3**：胶囊式 tonal 选中态，以及底栏中央突出的「新对话」主操作（FAB）。

不复制文章图片、@bozhou_ai 示例图或 Apple / Microsoft / IBM 的 logo、字体与品牌配色；全部视觉值复用 Prism 现有 `--p-*` token 与琥珀主色，因此深/浅主题保持一致。

## 范围

只做移动端，**桌面布局、后端 API、审批策略、主题 token 本体均未改动**：

- 仅 ≤760px 视口渲染底部导航与中心 FAB；桌面 DOM 中不出现该组件。
- 设置入口保持在顶栏齿轮；设置页不显示底栏。
- 侧栏抽屉打开时底栏暂时隐藏，关闭后恢复。
- 其他二级入口（项目与文件夹、扩展与工具、远程连接等）仍留在侧栏「更多」，本轮未扩成更多底部标签。

## 改动

- `agent/web/src/ui/MobileTabBar.tsx`（新）：
  - 四个主入口：**对话**（chat，activeFor：chat / history）、**任务**（tasks）、**资料**（library，activeFor：library / memory）、**自动化**（scheduled）。
  - 中间为 **新对话** FAB，含 plus 图标与文字，`aria-label="新对话"`，点击调用 `onNewConversation`。
  - `<nav aria-label="移动端主导航">`；当前项设置 `aria-current="page"` 和 `.is-active`。
- `agent/web/src/ui/PrismApp.tsx`：在 `viewportWidth <= 760 && !sidebarVisible` 时挂载 `MobileTabBar`；`view` 传入当前视图，`onView` 复用 `openView`，`onNewConversation` 复用 `newConversation()`。`view === "settings"` 的提前返回路径不包含该组件。
- `agent/web/src/ui/ui.css`（文件末尾追加）：
  - 默认 `.pr-mobile-tabbar { display: none; }` 作为桌面兜底。
  - `@media (max-width: 760px)`：`.pr-workspace` 增加 `padding-bottom: calc(64px + env(safe-area-inset-bottom, 0px))`，避免底栏遮住输入区；底栏为 fixed、5 列（`1fr 1fr 68px 1fr 1fr`），高度 64px + 安全区，`background: color-mix(in srgb, var(--p-bg) 84%, transparent)` + `backdrop-filter: blur(18px) saturate(1.25)`，顶部细边线与轻阴影。
  - 选中项图标放入 42×27 的胶囊底，使用 `--p-accent-soft` 底与 `--p-accent` 图标；FAB 使用 42×42、圆角 15px 的 `--p-accent` 浮起按钮，上移 3px，悬停/按下轻反馈，焦点可见。
  - `prefers-reduced-motion: reduce` 下关闭过渡。
- `agent/web/tests/mobile-tabbar.test.tsx`（新）：1 条组件测试，覆盖按钮顺序（对话/任务/新对话/资料/自动化）、`history`/`memory` 的归属高亮、tab 点击回调与 FAB 回调。

## 验证

- web：
  - `tsc --noEmit`、`tsc -p tsconfig.test.json` 均通过；
  - **41 files / 269 tests pass**；
  - `vite build` 通过。
- agent 根目录：`npm run lint` 0 errors / 6 既有 warnings；`npm run lint:agent-breakpoints` 65 个文件、31 处断点全部登记（新增的两处 `max-width: 760px` 规则）。
- 官方浏览器 E2E：`AGENT_E2E_SKIP_BUILD=1 node scripts/agent-browser-e2e.mjs` **PASS**（桌面导航、设置页、消息流式回复、390×844 无横向溢出、无 console.error）。
- 真实 Chrome + 真内核 + 本地 mock SSE 模型移动端验收（`_tmp/prism-mobile-hig/mobile-e2e.mjs`，仅本地证据，未提交）：
  - 390×844（`mobile: true`）首屏出现底栏，5 个按钮顺序正确；点「任务」「资料」「自动化」「对话」均实际切换视图且高亮随动；
  - 点 FAB 后回到空白新对话（`.pr-home textarea` 可见、无旧消息）；
  - 发一条消息收到 mock SSE 回复，`.pr-assistant-message` 渲染完成；实测底栏 `top=780, bottom=844, height=64`，输入区 `dockBottom=780`，**overlap=0**；
  - 打开侧栏时底栏消失，关闭后恢复；顶栏齿轮进入设置页，`.pr-mobile-tabbar` 不存在，返回后恢复；
  - 深色与浅色主题各截首页/任务等页面，打开 `任务`、`资料` 等页面均无横向溢出；全程 console error / uncaught exception 为 0；
  - 桌面 1440×900：底栏 DOM 不存在、无横向溢出，布局与改动前一致（该项改动不产生桌面样式规则）。
  - 截图：`_tmp/prism-mobile-hig/shots/`（`mobile-home-dark-390.png`、`mobile-chat-dark-390.png`、`mobile-tasks-dark-390.png`、`mobile-library-dark-390.png`、`mobile-home-light-390.png`、`mobile-tasks-light-390.png`、`mobile-sidebar-light.png`、`mobile-settings-light.png`、`desktop-home-light-1440.png`），日志 `_tmp/prism-mobile-hig/mobile-e2e.log`。

## 边界

- 只在 CSS 视口 ≤760px 生效；未在真机 iOS/Android 浏览器或 PWA 全屏场景验证，`env(safe-area-inset-bottom)` 的实际生效依赖宿主浏览器。
- 保留哪些入口、设置仍走顶栏：底栏不重复设置按钮，也不为「项目/扩展/远程」新增标签；这些入口继续在侧栏与桌面导航。
- 本目录截图与 harness 仅作本地验收材料，不随仓库提交。

## MOBILE-2（2026-12-29 后续小修）：≤640px 顶栏收敛

### 问题

- 移动端侧栏始终是收起态，顶栏因此一直显示 mini brand；同时工作区下拉显示完整名称，两个元素与右侧操作一起挤压标题。
- 原有 `@media (max-width: 640px)` 把会话标题按钮限制为 `max-width: 25vw`（390px 下上限 97.5px），实际会话标题只剩 3–4 个字就被省略。

### 改动

仅在既有 `@media (max-width: 640px)` 块内调整，桌面（>640px）与 641–900px 平板规则保持原样：

- `.pr-header-mini-brand { display: none; }`：隐藏顶栏重复的小号 Prism 标记（侧栏与首页仍有品牌标识）。
- 工作区下拉图标化：`.dropdown-value { display: none; }`，trigger 改为 34×32px 居中图标；原有 `aria-label="当前文件夹：<名称>"` 与 `title="选择 Prism 工作的文件夹"` 保留，点击仍可切换工作区。
- `.session-title-button`：`max-width: min(48vw, 260px)`、13px 字号、收紧 padding/gap；仅在 ≤640px 隐藏默认 `opacity: 0` 的悬停重命名铅笔图标（点击标题仍进入重命名）；`.session-title-input` 同步宽度/字号。

### 验证（本地证据 `_tmp/prism-mobile-polish/`，未提交）

- 真 Chrome + 真内核 + 本地 mock SSE，390×844：
  - mini brand `display: none`；工作区 trigger 宽 **34px**、value `display: none`、`aria-label` 为「当前文件夹：默认工作区」、`title` 存在；点击后菜单打开，`aria-expanded=true`、选项 `["默认工作区"]`，可再次点击关闭；
  - 会话标题「请用一句话介绍移动端导航」：按钮宽约 **164.5px**（旧上限 97.5px），文本 range 宽 **154.45px** vs span **154px**，截断检查 false；截图确认 12 字标题完整显示；header `scrollWidth-clientWidth=0`；
  - 回复、FAB、底栏 `overlap=0`、深浅色 390×844 截图、侧栏/设置隐藏底栏、无横向溢出、无 console error 均复验通过；
  - 桌面 1440×900：工作区 trigger 宽 **116px**、value `display: block`、header 无溢出、底栏不存在、无横向溢出；桌面截图与上一轮字节一致（`sha256: b6d4d018...`）。
- 回归：`tsc --noEmit`、`tsc -p tsconfig.test.json` 通过；**41 files / 269 tests pass**；`vite build` 通过；官方 mock E2E PASS；lint 0 errors / 6 既有 warnings；breakpoints 65 文件 / 31 处全部登记。

### 边界

- 只影响 ≤640px 顶栏；641px 以上顶栏完全沿用原样式。
- 未改动 `agent/web/index.html` 的 viewport meta，未启用 `viewport-fit=cover`：刘海/安全区顶部与 PWA 全屏需要真机或可用设备模拟验证，后续单独处理；本轮不让页面在未验证情况下延伸到顶部缺口区。
- 工作区名称在 ≤640px 只通过图标 + 可访问名称/tooltip 呈现；超长会话标题仍按单行省略（正常截断），本次只解决过窄导致的过度省略。
- 不改后端、API、审批与主题 token。
