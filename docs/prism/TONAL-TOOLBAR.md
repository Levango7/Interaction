# 桌面顶栏工具组与 tonal 选中态统一（TONAL-1，2026-12-29）

> 基线：origin/main `d74c43a5`。分支 `feat/prism-tonal-toolbar`，worktree `F:\wt\prism-tonal`。

## 来源与原则

延续同一篇微信公众号文章《用 AI 做 UI，建议大家直接抄大厂的作业》里的两个方向：

- **Fluent 2**：紧凑工具栏按用途分组，减少散落按钮的噪音。
- **Material 3**：选中态用同色系的 tonal 底（`--p-accent-soft`）表达层级，主操作保留唯一墨色，不让选中项抢主按钮。

不引入新颜色/字体/图片素材，不改任何主题 token 的值；所有 accent 预设（amber / sky / celadon / rose / violet）自动适配。

## 改动

- `agent/web/src/ui/Header.tsx`：
  - 把顶栏右侧的「搜索」「设置」收进 `<div className="pr-header-tools" role="group" aria-label="界面工具">`；
  - 两个按钮的 `aria-label`、`title`、`onClick` 不变。
- `agent/web/src/ui/ui.css`：
  - `.pr-header-tools`：桌面（>900px）使用轻量工具组胶囊 —— `padding: 2px`、1px `--p-line` 边、11px 圆角、`color-mix(in srgb, var(--p-surface) 70%, transparent)` 底；不改按钮尺寸与点击行为。
  - 在既有 `@media (max-width: 900px)` 内重置 `.pr-header-tools` 的 padding/边框/背景，窄屏与 390 移动端顶栏保持原来的无胶囊排布。
  - 统一以下选中态为 `background: var(--p-accent-soft)`、浅 accent 描边（`color-mix(in srgb, var(--p-accent) 18%, transparent)`，执行现场按钮用 22% 混入 line）、`box-shadow: none`、文字保持 `--p-text`：
    - 侧栏最近会话 `.pr-recent-item.is-active`
    - 侧栏主导航 `.pr-nav-item.is-active`（图标取 `--p-accent`）
    - 顶栏「执行现场」`.pr-rail-toggle.is-active`（图标取 `--p-accent`）
    - 下拉已选项 `.pr-app .dropdown-option.is-selected`
    - 设置分类 `.pr-settings-root .settings-nav button[aria-current="page"]`
    - 资料分段标签 `.pr-knowledge-tab.is-active`（图标取 `--p-accent`）
    - 全部对话分段标签 `.pr-view-host .history-tab.is-active`
    - 工作区行 `.pr-view-host .workspace-row.is-active`
    - 扩展与工具分段标签 `.pr-view-host .extension-tabs button.is-active`（图标取 `--p-accent`）
- `agent/web/tests/header.test.tsx`（新）：1 条单测，验证顶栏 `role="group"` 可访问名称「界面工具」、搜索/设置按钮位于组内并保持回调。

## 验证

- 真 Chrome + 真内核 + 本地 mock SSE（1440×900 与 390×844），harness `_tmp/prism-tonal/desktop-e2e.mjs`（仅本地证据，未提交）：
  - 桌面 `.pr-header-tools`：`role=group`、`aria-label=界面工具`、按钮顺序 `搜索,设置`、宽 75px、`padding-top: 2px`、`border-top: 1px`、`background: color(srgb 1 1 1 / 0.7)`。
  - 浅色：最近会话、执行现场、侧栏导航、资料标签、历史标签、设置分类背景全部计算为 `rgb(246, 236, 226)`，与探针 `var(--p-accent-soft)` 一致；`box-shadow: none`；文字 `rgb(35, 34, 30)`。
  - 深色：同上选中态背景 `rgb(44, 33, 24)`，文字 `rgb(240, 237, 228)`。
  - 浅色 + sky 强调色：设置分类背景 `rgb(234, 243, 247)`，随 accent token 自动变化。
  - 所有这些状态下打开页面均无横向溢出（`overflow=0`），无未捕获异常 / console.error。
  - 390×844：`.pr-header-tools` 计算为 `padding-top: 0px`、`border-top-width: 0px`、`background: rgba(0, 0, 0, 0)`，可访问名称保留；移动端首页截图与上一轮 SHA-256 一致（`7ae8e127…`）。
  - 截图/日志：`_tmp/prism-tonal/shots/`（`desktop-home-light-1440.png`、`desktop-chat-light-1440.png`、`desktop-rail-light-1440.png`、`desktop-tasks-light-1440.png`、`desktop-library-light-1440.png`、`desktop-history-light-1440.png`、`desktop-settings-light-1440.png`、`desktop-chat-dark-1440.png`、`desktop-library-dark-1440.png`、`desktop-settings-dark-1440.png`、`desktop-settings-sky-light-1440.png`、`mobile-home-tonal-390.png`）与 `_tmp/prism-tonal/desktop-e2e.log`。
- 回归：
  - `tsc --noEmit`、`tsc -p tsconfig.test.json` 通过；
  - **42 files / 270 tests pass**（新增 Header 单测）；
  - `vite build` 通过；官方 mock E2E **PASS**；
  - lint 0 errors / 6 既有 warnings；breakpoints 65 文件 / 31 处全部登记。

## 边界

- 只改视觉状态与顶栏分组，不改页面信息架构、路由、侧栏/右栏结构、API、审批或主题 token 值。
- 工具组胶囊只在 >900px 显示；窄屏/平板/移动端保持原布局。
- 未纳入本次统一的选择态：计划时间预设（仍是墨色开关）、设置项内部的小开关/控件、工作区高级列表以外的其他控件；后续如需可单独评估，避免一次改动过大。
- 刘海/PWA 安全区仍未启用 `viewport-fit=cover`，需要真机或可用设备模拟验证后再单独处理。

## TONAL-2（2026-12-29 收尾）：计划时间预设与设置分段控件

> 后续批次 SAFE-1 一并补齐上面两条边界；详见 `docs/prism/SAFE-AREA.md`。

- `.pr-schedule-preset.is-active`：原来使用 `--p-ink` 墨底（会和主操作抢层级），现改为 `background: var(--p-accent-soft)`、`border-color: color-mix(in srgb, var(--p-accent) 18%, transparent)`、`box-shadow: none`；预设主文字回到 `--p-text`，说明文字回到 `--p-text-3`。
- 设置页分段控件 `.segmented button[aria-pressed="true"]`：保持 `--accent-soft` 底，内描边从 32% accent 调整为 18%，与 TONAL-1 的 tonal 选中态一致。
- 实测（真 Chrome 390×844 模拟安全区 + 1440×900 桌面）：计划预设激活态背景 `rgb(246, 236, 226)` == `--p-accent-soft`、`box-shadow: none`；设置分段激活态背景同 token、内描边为 `accent 18% inset`；均无横向溢出。
- 其余设置项内部非选中态控件、计划表单字段等不属于选中态统一范围。

## TONAL-3（SAFE-2 附带）：全部对话行选中态

- `.pr-view-host .history-row.is-active`：从仅 `accent 45%` 边框改为 `background: var(--p-accent-soft) !important`（保留 18% accent 描边），与当前会话/分段标签/设置分类一致；桌面「全部对话」截图可见当前行柔和强调底。
