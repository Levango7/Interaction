# Prism Agent 发布收尾验收（2026-12-28）

> 基线：main `5cf3f4ac`（含 UI-5 `#140`、UI-6 `#141`）
> 分支：`feat/prism-release-polish`（worktree `/f/wt/prism-release-polish`）
> 目标：把「现有但没做完善」的桌面项补齐并验证，不引入新功能面。

## 1. 本轮补齐的两件事

| 事项 | 问题 | 处理 |
|---|---|---|
| 开机自启没有入口 | `desktop/main.js` 与 `preload.js` 已有 `prism:get-autolaunch` / `prism:set-autolaunch`，但新设置页没有任何 UI 消费它，用户实际打不开开关 | 设置 → 通用新增「开机自启」开关（桌面端 `开启/关闭`，浏览器态只读「仅桌面版」）；新增 `desktop/lib/auto-launch.js` 收敛注册/读取/自愈逻辑；主进程 IPC 改用该 helper |
| `npm run dist` 在本机 junction worktree 失败 | 脚本调用 `electron-builder` 依赖 PATH，在 `desktop/node_modules` 为 junction 时解析失败 | `dist` / `dist:dir` 改为 `node node_modules/electron-builder/cli.js …`；`test-packaging-config.mjs` 新增回归断言防止退回 PATH 依赖 |

### 开机自启语义

- 开启：写当前用户启动项 `HKCU\…\Run\com.prism.agent`，值为 `"<exe>" --hidden`；
- 读取：返回真实状态；发现旧安装路径/旧参数时按当前 exe 重注册自愈；
- 尊重系统禁用：用户在系统启动项里禁用（`enabled=false`）时不自动抢回；
- 便携版：注册用户双击的 `PrismAgent-*-portable.exe` 本身（来自 electron-builder
  `PORTABLE_EXECUTABLE_FILE`），不注册临时解压目录里的 exe；
- 关闭：删除启动项，回读为 `false`。

## 2. 改动文件

- `desktop/lib/auto-launch.js`（新）、`desktop/scripts/test-auto-launch.mjs`（新）、`desktop/main.js`
- `desktop/package.json`、`desktop/scripts/test-packaging-config.mjs`、`.github/workflows/prism.yml`
- `agent/web/src/components/SettingsView.tsx`、`agent/web/tests/settings-view.test.tsx`
- `desktop/README.md`、`docs/prism/RELEASE-READINESS-20261228.md`（本文件）、`docs/agent-board.md`

## 3. 验证结果

### 3.1 本地门禁

- `node --test desktop/scripts/test-auto-launch.mjs`：**9 pass**（读写/路径自愈/旧参数修正/尊重禁用/portable 口径）
- `node --test` 全部桌面脚本：**33 pass / 0 fail**（含 packaging config 新增回归）
- `agent`：typecheck（web + web tests）通过；lint **0 errors / 6 既有 warnings**；
  web 全量 **38 文件 / 259 tests pass**（新增开机自启 4 例）
- `cd desktop && npm run dist`（本机 Windows，junction worktree）：**成功**（验证了脚本修复），
  产物未签名（无证书）。

最新产物（`desktop/dist/`，不入库）：

| 产物 | 大小 | sha256 |
|---|---:|---|
| `PrismAgent-0.1.0-x64-setup.exe` | 121,098,099 B | `d4c23248f57843761727d8d6901479b907c5e481e8625a6221f4363a6d9228f3` |
| `PrismAgent-0.1.0-x64-portable.exe` | 110,003,192 B | `3813aeff4380f522a0826220fe3a1497d0ce33160ae456219503444958751ba7` |

### 3.2 真 Electron：开机自启 + 托盘常驻

使用隔离 `--user-data-dir` 启动真实打包 exe，通过设置页 UI 点击「开启/关闭」，
同时读 Windows 启动项验证：

- **win-unpacked**：13/13 PASS
- **NSIS 静默安装后的 exe**：13/13 PASS
- **portable exe**：13/13 PASS

实测证据：

- 开启后设置页显示「已开启」，`window.prismDesktop.getAutoLaunch()` 返回 `{openAtLogin:true}`；
- 注册表出现 `com.prism.agent` = `"<当前 exe>" --hidden`（unpacked/安装版/portable 三种形态均指向
  正确的可执行文件；portable 为 `PrismAgent-0.1.0-x64-portable.exe`，不是 Temp 解压 exe）；
- 杀掉进程重启后 `getAutoLaunch()` 仍为 `true`（状态持久化）；
- 点「关闭」后设置页回「已关闭」，`getAutoLaunch()` 为 `false`，注册表项被删除；
- 测试结束后清理检查：`HKCU\…\Run` 无 Prism 条目；
- **托盘常驻**：win-unpacked 与安装版对主窗口执行系统关闭（`CloseMainWindow`）后窗口隐藏，
  `document.visibilityState=hidden`，进程与页面仍存活、CDP 可访问；未验证托盘图标右键菜单点击；
- 两阶段页面均无未捕获异常 / `console.error`。

### 3.3 打包版 P2 功能逐项点击

对最新 win-unpacked 跑打包版 P2 冒烟：**25/25 PASS**（隔离 user-data + CDP 真实交互）：

- 模型 profile：设置页新建「验收配置」→ 保存（默认 profile 仍生效）→ 字段/单价持久化 →
  磁盘 `model-key-<id>.enc` 存在且全目录无明文 Key → 设为当前（内核重启 + 页面重载后仍生效）→
  删除当前 profile 回落默认并删除对应密钥文件；
- 备份导出：设置 → 数据 → 「导出备份」触发 `prism-backup-YYYY-MM-DD.json` 下载，payload
  `schemaVersion=1`、含 sessions/messages/tasks/memories/notes，且不含刚输入的 Key；
- 版本更新：设置 → 数据 → 版本更新 → 「检查更新」返回并渲染真实结果
  （当前无 `prism-agent-v*` Release：“尚无 Prism Agent 桌面版发布记录”，不误报旧工坊版本）；
- 全程无页面异常 / console error。
- 同一套 P2 冒烟在 **portable** 构建上复跑：**25/25 PASS**（含 profile 加密/切换/删除、导出、版本更新）。

### 3.4 安装器（最新构建）

- 静默安装到临时目录 `F:\wt\prism-release-install-test`：exit 0，安装目录含
  `Prism Agent.exe`，卸载注册项指向安装目录；
- 安装版启动 + 隔离 user-data：首页渲染、`开机自启` 全程通过（见 3.2）；
- 静默卸载：exit 0，安装目录删除；卸载注册项清空；`%APPDATA%\prism-agent-desktop\data\agent.db`
  仍存在（用户数据保留），`%APPDATA%` 凭据文件无残留；
- portable 独立启动：本轮验证了独立启动 + 设置页 + 开机自启；真实模型全链路见 UI-6
  (`docs/prism/FRONTEND-REBUILD.md` §12，基于 main `03956a31` 的构建)。

## 4. 仍未完成 / 边界

- **未签名**：本机无证书，`CSC_LINK`/`CSC_KEY_PASSWORD` 未配置；这两个产物不能当作已签名发布包。
- 未做正式 GitHub Release / `prism-agent-v0.1.0` tag 发布与自动更新云端链路；
- 未在全新 Windows 用户/VM 上走 GUI 安装向导与 SmartScreen 提示（UI-6 与 W0 已做隔离目录静默安装/卸载）；
- 未做跨版本升级（当前仅 0.1.0，本轮仅同版本覆盖安装；NSIS 更新分支 `isUpdated` 的凭据保留
  规则无跨版本实测）；
- 托盘图标菜单点击（显示/退出/模型接入）未做自动化；
- 真实模型端到端（读→审批→写→预览→在文件夹中显示）已由 UI-4/UI-6 在旧一轮构建上覆盖，
  本轮未重复调用外部模型。

## 5. 合并与 CI

- PR #142（squash `2cac19ef`）合入 main；CI 全绿：kernel ×2、server-verify 34s、
  test ubuntu 13m29s / windows 16m52s、e2e 9m3s。
- 本机门禁：desktop 33 pass；web 38 文件 / 259 tests；server 454（453 pass / 1 skip）；
  四腿 typecheck；lint 0e/6w；breakpoints 63 文件 / 28 处；build 通过。
