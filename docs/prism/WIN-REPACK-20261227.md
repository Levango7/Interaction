# Windows 桌面重打包与原生验收（W0 重启，2026-12-27）

> 基线：main `fd226c77`（含 UI 重做 UI-0..UI-3 #135–#138 与 P2 批 #131–#134）
> 分支/工作树：`chore/prism-win-repack-20261227`（`/f/wt/prism-win-repack-20261227`，隔离构建）
> 产物：`desktop/dist/`（生成物，不入库）

## 1. 背景与分工

- UI 线（2026-12-26/27）完成前端重做四阶段并全部合并：
  - UI-0 #135：对话优先新前端（首页 / 对话 / 审批 / 执行现场 / 主题）；
  - UI-1 #136：设置中心与全部二级界面重排；
  - UI-2 #137：真实模型任务验收 + 只读文件预览（`GET /api/workspaces/:id/file`）；
  - UI-3 #138：拒绝/取消→续跑真实模型 dogfood + 桌面 `prism:reveal-file`。
- 原 W0（Windows 重打包）在 UI 线开工时暂停并释放；UI 线占用全部释放后，本线按板面
  `docs/agent-board.md` 协调分工重启 W0：**UI 线继续拥有 `agent/web/src/ui/**` 后续迭代**，
  本线负责桌面打包 / 原生验收与 P2-A/B/C + UI-3 能力的打包版落地验证（不修改 `agent/web/src/ui/**`）。
- 本次重打包验证的是**最新 main** 上 UI 重做 + P2-A 模型 profile / P2-B 更新检查 / P2-C
  备份导出 / UI-3 `reveal-file` 在桌面安装包中的真实形态。

## 2. 构建

环境：Windows 10.0.26300 x64，Node 26，electron-builder 26.18.0，Electron 44.13.3，
**未提供签名证书（`CSC_LINK`/`CSC_KEY_PASSWORD` 未设置），三套产物均为未签名构建**。

命令（隔离 worktree，`desktop/node_modules` 以 junction 复用本机安装；本机 `npm run dist`
的 shell PATH 未能解析 junction 下的 `.bin`，所以 prebuild 后直接调用 CLI）：

```bash
cd desktop
node scripts/prebuild.mjs
node node_modules/electron-builder/cli.js --win --x64 --publish=never
```

prebuild 结果：kernel 单文件 `resources/kernel/index.js`（1208 KB），web 构建产物
（`index-*.css` 193.14 kB + `index-*.js` 579.79 kB，含新 `ui/` 设计系统）拷入 `desktop/web/dist`。

产物（`desktop/dist/`）：

| 产物 | 大小 | sha256 |
|---|---|---|
| `PrismAgent-0.1.0-x64-setup.exe`（NSIS） | 116 MB | `33d4e6bde4e5c9fa980e419515e4efda6a2f4b4c13e67ae3e97436260acf11ff` |
| `PrismAgent-0.1.0-x64-portable.exe` | 105 MB | `0b287a1813d4b40d65482e9b989a83c21ed0667b7281de3898faeed83065a62f` |
| `win-unpacked/Prism Agent.exe` | 237 MB | —（目录形态） |

## 3. 原生验收结果

### 3.1 unpacked 启动（`--hidden`）— PASS

- 以 `--hidden --remote-debugging-port=9345` 启动 `dist/win-unpacked/Prism Agent.exe`；
- CDP 页面标题 `Prism Agent`，页面 URL 为内核随机端口 `http://127.0.0.1:<port>/`；
- 新前端根节点 `.pr-app` 渲染成功（首页文案「今天，想完成什么？」/「新对话」/ 侧栏
  「全部对话 / 任务 / 资料 / 自动化 / 仅在这台电脑上」），页面文本无旧壳残留；
- 页面内 `fetch("/api/health")` 返回 `{ ok: true, model: { name: "prism-demo", demo: true } }`；
- 无未捕获异常 / `console.error`；
- `--hidden` 下进程 `MainWindowHandle = 0`，同时 CDP `/json/list` 返回 200（窗口隐藏但内核与页面可服务）。

### 3.2 NSIS 静默安装 → 启动 → 静默卸载 — PASS

- 静默安装：`PrismAgent-0.1.0-x64-setup.exe /S /D=F:\wt\prism-w0-install` → exit 0，
  `Prism Agent.exe` 落在安装目录（116 MB 安装包解包正常）；
- 启动安装后的 `Prism Agent.exe --hidden --remote-debugging-port=<port>`：新 UI `.pr-app`
  渲染、`/api/health` ok、无 console error（与 unpacked 同结果）；
- 静默卸载：`Uninstall Prism Agent.exe /S` → exit 0，安装目录被删除
  （`Test-Path F:\wt\prism-w0-install` → False）；卸载前确认本机 `%APPDATA%\prism-agent-desktop`
  下没有 `model-key*.enc` / `git-tokens.enc`（避免误删真实凭据）。

### 3.3 便携版 — 已构建

`PrismAgent-0.1.0-x64-portable.exe` 构建成功（105 MB）；未单独启动（与 NSIS 内嵌相同 payload，
仅外壳解压方式不同；不做重复启动验收）。

### 3.4 桌面辅助单测（打包版相关能力）

`node --test desktop/tests/reveal-path.test.cjs desktop/scripts/test-model-profiles.mjs
desktop/scripts/test-update-check.mjs desktop/scripts/test-kernel-host.mjs` → **16 pass / 0 fail**
（reveal-path 3、model-profiles 4、update-check 4、kernel-host 5）。

## 4. 结论与边界

- 最新 main 的 UI 重做 + P2 能力已进入 Windows 桌面真实安装包：unpacked / NSIS 安装后均能
  启动、隐藏启动、渲染新 UI、健康检查通过；NSIS 静默安装/卸载闭环通过；当前产物为
  **未签名构建**（符合 desktop/README.md 的签名/未签名口径）。
- 未覆盖：便携版单独启动；打包版内 `reveal-file` 的真实点击（本轮仅 helper 单测，
  需配合一次带文件的对话验收）；应用内模型 profile / 更新检查 / 导出功能的打包版逐项点击
  （由 web 单测与 UI 线真实模型验收覆盖，打包版仅验证了页面与健康）；未重新签名与发布 Release。
- 环境备注：本机在 junction node_modules 下 `npm run dist` 找不到 `electron-builder`，
  改为直接 `node node_modules/electron-builder/cli.js`；不是打包配置缺陷，后续可把
  `desktop/package.json` 的 `dist` 脚本改为显式 node CLI 以避免 PATH 依赖（待确认，不在本轮改动范围）。
