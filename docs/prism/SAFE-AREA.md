# 刘海 / PWA 安全区适配与剩余选中态收尾（SAFE-1，2026-12-29）

> 基线：origin/main `c7f70059`。分支 `feat/prism-safe-area`，worktree `F:\wt\prism-safe`。

## 问题

- `agent/web/index.html` 的 viewport meta 只有 `width=device-width, initial-scale=1.0`，未启用 `viewport-fit=cover`；在 iPhone 刘海/PWA 全屏场景下，页面无法按安全区自动避让。
- 之前几轮在边界中把安全区留待真机验证；本轮确认本机 **Chrome 159 支持 CDP `Emulation.setSafeAreaInsetsOverride`**，可以注入真实安全区数值并验证 `env(safe-area-inset-*)`。
- TONAL-1 边界中未统一的计划时间预设（墨色开关）与设置分段控件，本轮一并收尾。

## 改动

- `agent/web/index.html`：viewport meta 增加 `viewport-fit=cover`。
- `agent/web/src/ui/ui.css`：
  - 顶栏 `.pr-header`：高度与 flex-basis 增加 `env(safe-area-inset-top)`，padding 接入 top/left/right；既有 `@media (max-width: 900px)` 顶栏 padding 同步接入安全区。
  - 侧栏 `.pr-sidebar` 基础 padding 接入四向安全区；≤900px 固定抽屉及 `.is-collapsed` 覆盖同步接入。
  - `.pr-header-tools` 窄屏重置保留；≤900px `.pr-workspace` 增加 `padding-bottom: env(safe-area-inset-bottom)`（≤760px 的底部导航规则随后覆盖为 `64px + safe-bottom`）。
  - 移动底栏 `.pr-mobile-tabbar`：高度 `64px + safe-bottom` 不变，左右 padding 增加 `env()`；工作区底部空间保持 `64px + safe-bottom`。
  - 搜索框：`.pr-search-backdrop` 基础与 ≤640px padding 接入四向安全区；≤640px `.pr-search-dialog` 的 max-height 减去上下安全区与 62px 备用间距，避免长结果顶到 Home Indicator。
  - 设置页：`.pr-settings-root .settings-side/.settings-main` 与 `.pr-settings-v2 .settings-side/.settings-main` 的基础/移动 padding 接入安全区。
  - 设置页待确认提醒 `.pr-settings-approval` 的 right/bottom 接入安全区。
  - 计划时间预设 `.pr-schedule-preset.is-active` 从墨底改为 `--p-accent-soft` 底、18% accent 描边、无阴影，文字回到 `--p-text` / `--p-text-3`（TONAL-2）。
- `agent/web/src/agent-ui.css`：设置分段控件 `.segmented button[aria-pressed="true"]` 保持 `--accent-soft` 底，内描边由 32% accent 降到 18%，与新 tonal 选中态一致（TONAL-2）。
- `agent/web/src/styles.css`：` .utility-panel` 的 left/bottom 接入安全区。

## 验证

- 真 Chrome 159（CDP `Emulation.setSafeAreaInsetsOverride`，390×844，`mobile: true`，top=47px / bottom=34px / left=right=0）：
  - viewport meta 渲染为 `width=device-width, initial-scale=1.0, viewport-fit=cover`；
  - 顶栏 `padding-top=47px`、高度 `103px`（56+47），汉堡按钮 `top=57.5px`，不进入刘海区；
  - 底栏高度 `98px`（64+34）、`top=746/bottom=844`，工作区 `padding-bottom=98px`；
  - 会话页输入区 `dockBottom=746` 与底栏 `top=746` 对齐，`overlap=0`；
  - 侧栏抽屉 `padding-top=62px`（15+47），品牌 `top=62px`，底部按钮 `bottom=798px <= 810px`（844-34）；
  - 设置页 `.settings-side padding-top=61px`（14+47）、品牌 `top=61px`，主区 `padding-bottom=74px`（40+34）；
  - 搜索浮层 `padding-top=89px`（42+47）、`padding-bottom=44px`（10+34），对话框 `top=89px`，`max-height=701px`（就算撑满底部也止于 790px，仍高于 810px 安全线）；
  - 以上画面全部 `overflow=0`，无 console.error / 未捕获异常。
- 清零安全区（top=0 / bottom=34→0 覆写为 0）：顶栏 `padding-top=0px`、高度 `56px`，底栏 `64px`，工作区 `padding-bottom=64px`，布局恢复改动前。
- 桌面 1440×900（安全区 0）：计划时间预设激活态背景 `rgb(246, 236, 226)` == `--p-accent-soft`、`box-shadow:none`；设置分段控件激活态背景同 token、内描边 18% accent；无横向溢出。
- 常规回归：`tsc --noEmit` / `tsc -p tsconfig.test.json` 通过；**42 files / 270 tests pass**；`vite build` 通过；官方 mock E2E **PASS**；lint 0 errors / 6 既有 warnings；breakpoints 65 文件 / 31 处全部登记。
- 证据（仅本地，未提交）：`_tmp/prism-safe/safe-e2e.log`、`_tmp/prism-safe/shots/`（`safe-home-light-390.png`、`safe-chat-light-390.png`、`safe-sidebar-light.png`、`safe-settings-light.png`、`safe-search-light.png`、`safe-zero-390.png`、`desktop-schedule-light-1440.png`、`desktop-settings-light-1440.png` 等）。

## 边界

- 验证环境是 Windows 上的 Headless Chrome 159 + CDP 安全区覆写，**不是实体 iPhone/Android 或 Safari PWA**；真机发布前仍建议在 iOS Safari/PWA 做一次目检确认。
- 本次仅模拟 top=47px / bottom=34px，left/right 为 0；横屏左右安全区已在顶栏/侧栏/搜索/底栏/设置 padding 中接入 `env()`，但未单独模拟横屏刘海。
- 工具面板 `.utility-panel` 已接入 left/bottom 安全区，但本轮 harness 未展开该浮层做截图断言；其余主壳层（顶栏、侧栏、底栏、输入区、设置、搜索）均已覆盖。
- 不改后端、API、审批或主题 token 值；`viewport-fit=cover` 只改变页面可用到安全区的范围，所有新增像素都由 `env()` 派生，桌面/无安全区环境为 0。

## SAFE-2（2026-12-29 补漏）：固定浮层与左右安全区

### 补漏内容

- **工具面板真问题修复**：`styles.css` 在 `@media (max-width: 560px)` 里还有一条旧的 `.utility-panel { left: 8px; bottom: 8px; }` 覆盖，抵消了基础规则里的 `env()`；本轮把它也改为 `calc(8px + env(...))`。
- `.pr-skip-link`（主壳层）与 `.skip-link`（设置页）的 `top/left` 接入上下左右安全区。
- `.pr-preview-backdrop` 的 padding 接入四向安全区；`.pr-preview` 的 `max-height` 额外扣除上下安全区与 48px 间距。
- `.context-popover` 在窄屏固定定位时，`left/right/bottom` 接入左右与底部安全区。
- `.pr-view-host .history-row.is-active` 从仅 accent 描边改为 `--p-accent-soft` 底 + 18% accent 描边（TONAL-3），与其余选中态一致。

### 验证（Chrome 159 CDP，390×844）

- 安全区 top=47 / bottom=34：
  - 工具面板实际 `left=8px`、`bottom=802px`（844-42，CSS `bottom=42px`），不再压到 Home Indicator；
  - `.context-popover` `left=12/right=378/bottom=692`，底栏 `top=746`，不重叠；
  - 主壳层 `.pr-skip-link` 与设置页 `.skip-link` 计算 `top=57px`（10+47）、`left=12px`；
  - 前一轮的顶栏/侧栏/底栏/输入区/设置/搜索断言全部继续通过，`overflow=0`、无 console.error。
- 安全区 top=47 / bottom=34 / left=20 / right=20（校验横向避让）：
  - 顶栏 `padding-left=30px`（10+20）、`padding-right=32px`（12+20）；
  - 移动底栏 `padding-left/right=28px`（8+20）；
  - 跳过链接 `top=57px / left=32px`（12+20）；
  - 侧栏 `padding-left=32px`、品牌 `left=32px`；
  - 搜索遮罩 `padding-left/right=30px`（10+20），对话框 `left=30 / right=360`，未越界；
  - 全部 `overflow=0`。
- 清零安全区后恢复（顶栏 0/56px、底栏 64px、工作区 64px）；桌面 1440×900 计划预设与分段控件 tonal、无溢出。
- 回归：web **42 files / 270 tests pass**；双 typecheck、`vite build`、官方 mock E2E 全通过；lint 0 errors / 6 既有 warnings；breakpoints 65 文件 / 31 处全部登记。
- 证据（仅本地）：`_tmp/prism-safe2/safe-e2e.log`、`_tmp/prism-safe2/shots/`（`safe-utility-light.png`、`safe-context-light.png`、`safe-lr-390.png` 等）。

### 仍受环境限制的部分

- 主机没有 WebKit/Safari（仅 Chrome 159 / Edge），真机 Safari/PWA 的最终目检仍无法在此环境执行；现有证据为 Chromium + CDP 安全区覆写。
- `.pr-preview-backdrop` 已接入安全区样式，但 mock 工作区没有可预览文件，本轮 harness 没有展开该弹窗做截图断言。
- 旧版 `.sidebar` 移动规则在 TSX 中没有引用（属于未使用 legacy 样式），未纳入本次改动。
