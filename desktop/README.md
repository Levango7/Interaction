# Prism Agent · 桌面版

> **Prism 是面向个人用户的（toC）本地优先 Agent 应用。**
> 这个目录是它的 **Electron 宿主** —— 把 Agent 内核包成「装完 → 填一次 API Key → 就能用」的桌面应用。
>
> 定位与优先级依据：[`docs/prism/POSITIONING-toC.md`](../docs/prism/POSITIONING-toC.md)

---

## 1. 它是什么 / 不是什么

| | |
|---|---|
| **是** | 一个宿主：拉起 Agent 内核、给它一个窗口、管住凭据与系统能力 |
| **不是** | agent 循环的所在地（循环在内核里）；不是第二个产品；不是旧工坊的另一次重写 |

复用旧产品 `electron/` 的**壳**（托盘图标算法、托盘常驻语义、开机自启、导航守卫 + 外链白名单、
单实例锁、safeStorage 存凭据的纪律），换掉它的**载荷**（旧壳把 agent 循环放在页面里、
用 `agent-workbench.html` 当界面 —— 这两点正是本次要换掉的）。

**旧产品的 `electron/` 目录零改动**，已发布的 v3.7.156 桌面版不受影响。

---

## 2. 架构

```
┌─ Electron 主进程 ────────────────────────────────┐
│  · utilityProcess.fork(内核)   ← 用 Electron 自带 Node，不用打包 node.exe │
│  · 窗口加载 http://127.0.0.1:<内核自选端口>/      │
│  · API Key → safeStorage 加密 → 落 userData       │
│  · 托盘 / 开机自启 / 单实例 / 外链守卫             │
└───────────────────┬───────────────────────────────┘
                    │ HTTP + SSE（同一套契约，桌面端只是又一个宿主）
┌───────────────────▼───────────────────────────────┐
│  Agent 内核（agent/server）                       │
│  · HTTP + SSE · node:sqlite · 审批闸门 · 工具注册表 │
└───────────────────────────────────────────────────┘
```

三条关键设计：

| 设计 | 为什么 |
|---|---|
| **内核用 `utilityProcess` 起子进程，不在主进程里 import** | ① 符合内核架构 A2「宿主可替换」；② 内核崩溃不带走整个应用；③ 用 Electron 自带的 Node 运行时，**不用打包 node.exe** |
| **端口由内核自己选**（`AGENT_PORT=0`），内核从 stdout 回报实际端口 | 宿主若「先占一个端口再释放」去猜端口有竞态，**多开必撞**。内核自选 + 回报是零竞态做法 |
| **模型配置的表单只在桌面壳里有一份**（`resources/onboarding.html`） | 两处表单 = 两个真相源。React 侧只放一个「模型接入…」按钮，不复制表单 |

---

## 3. 三步验证（**没装 Electron 也能先验一半**）

```bash
# ① 构建内核 + 界面，并把内核打成单文件
cd F:\Nexus\Interaction
node desktop\scripts\prebuild.mjs

# ② 冒烟：不需要 Electron，验证「桌面端连内核」这一半的机制
#    （内核自选端口 / 令牌鉴权 / 界面同源托管）
node desktop\scripts\smoke-kernel.mjs
#    期望输出：6/6 项通过

# ③ 装依赖（需联网，约 100MB+）后真跑 / 打包
cd desktop
npm install
npm start        # 开发预览
npm run dist     # 产出 NSIS 安装包（…-setup.exe）+ 便携版（…-portable.exe）
```

> **第 ② 步是本仓库自己的验证资产**，它跑的是**桌面端真正依赖的那几条机制**，
> 不需要 Electron 二进制，因此可以在任何装了 Node 的机器上先跑一遍。
>
> 若终端继承了 `ELECTRON_RUN_AS_NODE=1`（某些 Electron/IDE/agent 宿主会设置），
> 直接运行打包后的 exe 会被当成 Node 并退出（`bad option: …`）。启动前清掉它即可：
> PowerShell `Remove-Item Env:ELECTRON_RUN_AS_NODE`，bash `unset ELECTRON_RUN_AS_NODE`。

---

## 4. 当前验证状态（**如实登记**）

| 项 | 状态 |
|---|---|
| 内核自选端口 + stdout 回报实际端口 | ✅ **实测通过**（smoke-kernel.mjs） |
| 令牌鉴权（缺令牌 401、带令牌 200） | ✅ **实测通过** |
| 界面由内核同源托管（`AGENT_WEB_DIR`） | ✅ **实测通过** |
| 内核打成单文件（esbuild 内联 zod） | ✅ **实测通过**（836 KB，无外部依赖） |
| **宿主场景工具通道**（内核拉目录 + 回调执行） | ✅ **实测通过**（冒烟 8/8：工具表含宿主工具 `workbench_list_tasks`，内核日志打印「external tools: …」） |
| **旧产品分块体系自检**（新块接入） | ✅ **实测通过**（`src:check` / `src:verify` 字节级往返 / `lint:layers` 逆层 0 新增 / `module-graph` 41 块） |
| `npm run prebuild` 全流程 | ✅ **实测通过**（内核 + 界面构建，esbuild 打包内核单文件，界面拷贝进打包目录；**失败即中止**） |
| Electron 主进程 / 托盘 / 窗口 | ✅ **Windows 原生窗口实测通过**（2026-12-27 UI-4 真窗口 + 真实模型；2026-12-28：win-unpacked 主窗口执行系统关闭 → 窗口隐藏、进程与页面仍存活，`--hidden` 启动无可见主窗口）—— 托盘图标菜单点击未做自动化（托盘常驻语义已验） |
| `npm run dist` 打包（NSIS 安装包 + 便携版） | ✅ **实测通过**（2026-12-28，本机 Windows；`dist`/`dist:dir` 改为直接 `node node_modules/electron-builder/cli.js`，不再依赖 junction 下的 PATH）：`PrismAgent-0.1.0-x64-setup.exe`（121,098,099 B，sha256 `d4c23248…9228f3`）、`PrismAgent-0.1.0-x64-portable.exe`（110,003,192 B，sha256 `3813aeff…51ba7`）；静默安装 → 启动/开机自启读写 → 静默卸载并删除目录通过，卸载后 `%APPDATA%` 数据保留；**未签名**（未配置证书） |
| 开机自启（设置 → 通用） | ✅ **实测通过**（2026-12-28，win-unpacked / NSIS 安装版 / portable 均 13 项检查 PASS）：UI 开关调用 `prism:get-autolaunch` / `prism:set-autolaunch`；开启写 `HKCU\…\Run\com.prism.agent` = 当前 exe + `--hidden`，重启后仍为开，关闭后注册表项删除；便携版注册用户双击的 portable exe（不是临时解压 exe）；旧路径/旧参数自动按当前 exe 重注册，系统启动项被禁用时不抢回 |
| safeStorage / 模型 profile（真实打包版） | ✅ **实测通过**（2026-12-28，打包版隔离 user-data）：设置页新建 profile → `model-key-<id>.enc` 密文落盘且磁盘无明文 Key → 设为当前触发内核重启并保持生效 → 删除当前 profile 回落默认并删除对应密钥文件；重新加载后 `hasKey` 为真；关闭窗口/重启进程状态一致 |

> **一句话**：**服务端、Windows Electron 主窗口、托盘常驻、开机自启、safeStorage 与 NSIS/便携版打包已跑通；安装包仍为未签名构建（需要证书后才能对外发布）。**

---

## 5. 用户路径（toC 最关键的一段）

```
装上 → 双击
      → 内核自启（demo 模型，立刻可用，不联网也行）
      → 进入主界面；首次运行不强制填 Key，设置页「Agent」高亮模型配置
      → 填 Base URL / 模型 / API Key → 保存
      → 内核重启（换端口换令牌）→ 主窗口自动接上真实模型
```

- **API Key 不进渲染进程**：只在主进程与系统密钥库之间流动，用 safeStorage 加密后落 userData。
  渲染进程只能读到「有没有配 Key」这个布尔值。
- **多模型配置（profile）**：设置页「模型设置」可保存多个 profile（名称 / Base URL / 模型名 /
  单价 / Key），切换即更新 `activeId` 并重启内核。每个 profile 的 Key 独立加密存储：
  默认 profile 沿用 `model-key.enc`，其余为 `model-key-<id>.enc`；老的「单对象」配置读取时
  自动迁移为默认 profile，旧 IPC 行为不变。
- **代码托管 token 同一套纪律**：GitHub / GitLab / Gitee 的访问令牌经 IPC 交主进程，
  safeStorage 加密为 `git-tokens.enc`（0600，fail-closed），启动/重启内核时由主进程
  回填给内核；渲染进程读不回明文。浏览器态（无桌面壳）只存在内核进程内存里，重启即失效。
- **拿不到系统加密能力就不存**（fail-closed）：宁可保存失败，也不把 Key 写成明文文件。
- **卸载保留数据、只清凭据**：配置、工作区与数据库都在 `app.getPath("userData")` 下，NSIS 配了
  `deleteAppDataOnUninstall: false`，卸载**不删**工作区文件、数据库与历史记录；
  `scripts/nsis/installer.nsh`（`build.nsis.include`）在卸载时只删凭据文件 `model-key*.enc` /
  `git-tokens.enc`，卸载欢迎页写明数据保留位置与彻底删除方式。需要彻底清除时，请在卸载后手动删除
  `%APPDATA%\prism-agent-desktop`（旧工坊目录与本应用无关，不会读写）。
- **开机自启**：设置 → 通用 → 开机自启。开启后写入当前用户的启动项并带 `--hidden`，登录系统后在托盘隐藏启动；便携版注册用户双击的 portable exe 本身（不是临时解压副本）；旧安装路径/旧参数读取时自动按当前 exe 修正，用户在系统启动项里禁用的不会被自动抢回。
- **「先用演示内核」也是一条正经出路**：不填 Key 也能把会话、工具、审批全链路跑通。

### 代码签名、发布与更新口径

- **签名**：electron-builder 在提供 `CSC_LINK` + `CSC_KEY_PASSWORD`（或 `WIN_CSC_LINK` +
  `WIN_CSC_KEY_PASSWORD`）时会给 Windows 安装包签名；本仓库不保存证书与密码。缺少证书构建出的
  包是**未签名**的，发布说明必须如实标注「未签名构建」，不得对外宣称已签名。
- **发布 tag 约定**：桌面发布使用 `prism-agent-v<version>`（例如 `prism-agent-v0.1.0`），并与
  `desktop/package.json` 的 `version` 对齐；旧工坊的 `v3.7.x` Release 与 Prism Agent 无关。
- **检查更新**：设置 → 数据 → 版本更新提供「检查更新」，只读查询 GitHub Releases API 并仅匹配
  `prism-agent-v*` 标签，不自动下载/安装；发现新版本时打开下载页由用户手动安装。可用
  `PRISM_UPDATE_FEED_URL` 指向镜像 feed（非默认地址不会附带 `GITHUB_TOKEN`），`GITHUB_TOKEN`
  仅用于默认 GitHub feed 规避匿名限流。

### 发布流水线（GitHub Actions）

`.github/workflows/prism-desktop-release.yml` 负责 Windows 打包与 Release 草稿：

- **手动构建（`workflow_dispatch`）**：在任意分支手动运行，跑 release 脚本单测 → `npm ci`
  （agent + desktop）→ 构建 setup/portable → 生成 `SHA256SUMS.txt` 与 `RELEASE_NOTES.md` →
  上传 artifact；**不创建 Release**，适合发布前验证。
- **发版（push tag `prism-agent-v*`）**：先校验 tag 与 `desktop/package.json` 的 `version`
  完全一致（`desktop/scripts/check-release-tag.mjs`，旧工坊 `v3.7.x` 或版本不一致直接失败）→
  构建 + 生成清单 → 上传 artifact → 创建 **draft GitHub Release**（`prerelease` 按 version
  是否含 `-` 自动判定）。draft 不会被应用内「检查更新」看到；人工核对产物与签名状态后再发布。
- **签名**：在仓库 Secrets 配置 `CSC_LINK` + `CSC_KEY_PASSWORD`（或 `WIN_CSC_LINK` +
  `WIN_CSC_KEY_PASSWORD`）时传给 electron-builder；未配置时 `signed=false`，`RELEASE_NOTES.md`
  明确写「未签名构建」与 SmartScreen 提示，不冒充已签名。
- **清单/校验和**：`desktop/scripts/release-manifest.mjs` 校验两个产物存在且体积正常，生成
  `SHA256SUMS.txt` 与 `RELEASE_NOTES.md`；任一产物缺失/体积异常/tag 不匹配即非零退出。
- **依赖锁定**：`desktop/package-lock.json` 锁定 Electron 44.13.3 / electron-builder 26.18.0，
  workflow 使用 `npm ci`。

发布步骤：先提升 `desktop/package.json` 的 `version` 并合并 → 推送 `prism-agent-v<version>`
tag → 等 `Prism Desktop Release` 完成 → 在 GitHub Release 草稿里核对产物/SHA-256/签名状态 →
手动发布（或补签名 secrets 后重跑）。

---

## 5. 与旧工坊的关系：不兼容、不共享数据

旧工坊（`agent-workbench.html` / `src/` / `electron/`）已作废，只做冻结归档。Prism Agent 桌面版是**独立的新应用**：

- 使用自己的 `app.getPath("userData")`（`%APPDATA%\prism-agent-desktop`），**不读取**旧工坊 `agent-workbench` 的 localStorage；
- 新壳**不加载**工坊页面，也**不包含** scene bridge / 场景工具 IPC；
- 通用外部工具能力仍保留在内核（`AGENT_EXTERNAL_TOOL_URL`），但由未来宿主按需接入，不再桥接旧工坊。

---

## 6. 目录

```
desktop/
  main.js                    主进程：内核子进程 / 窗口 / 托盘 / 凭据 / 外链守卫
  preload.js                 contextBridge 暴露的最小 API
  lib/
    kernel-host.js           内核子进程生命周期（启动 / 健康检查 / 重启 / 停止）
    shell-executor.js        本地 shell 执行器（loopback + 随机 token，供 shell_run 使用）
    model-config.js          safeStorage 存模型配置（fail-closed）
    auto-launch.js           开机自启：注册/读取/路径自愈（含 portable exe 口径）
    tray-icon.js             内联生成托盘图标（零外部文件依赖，源自旧壳）
  resources/
    onboarding.html          模型接入窗口（模型配置的唯一表单）
  scripts/
    prebuild.mjs             构建内核 + 界面 + esbuild 打包内核 + 拷贝进打包目录
    smoke-kernel.mjs         冒烟（不需要 Electron）
    clean-portable-temp.mjs  清理便携版留在 %TEMP% 的解压残留（强杀/正常退出 alike；默认 dry-run，--delete 才删）
    nsis/installer.nsh       卸载自定义：只清凭据 + 欢迎页提示（build.nsis.include）
  web/dist/                  界面产物（构建生成，不入库）
  resources/kernel/          内核产物（构建生成，不入库）
```

---

## 7. 本地 shell 执行器

主进程在启动内核前启动 `lib/shell-executor.js`：只监听 `127.0.0.1` 随机端口，使用随机
Bearer token，并通过 `KernelHost` 注入 `AGENT_SHELL_EXECUTOR_URL/TOKEN`（token 不进渲染进程、
不落盘）。因此桌面版开箱即可使用 `shell_run`：

- 每条命令仍由内核审批闸门拦下，审批卡展示完整命令，**必须读命令再批准**；
- Windows 用 PowerShell（`cmd.exe` 兜底）、其它平台用 `$SHELL`/`sh`；PowerShell 输出统一 UTF-8；
- 默认 30 秒超时、每流 512 KB 输出上限（超限标 `truncated`）；超时/取消会杀掉整个进程树；
- 命令以当前桌面用户权限运行，不是沙箱；只允许 loopback 且拒绝带 `Origin` 的浏览器请求。

## 8. 已知边界

- **旧工坊（`agent-workbench.html`）已作废**，只做冻结归档；Prism Agent 桌面版是独立的新 Agent 应用，
  不含工坊场景数据模型、仪表盘、scene bridge 或旧 userData 兼容。
- **定时任务**由内核 schedule runner 触发，在本地工作区执行；没有云端执行器。
- **多用户 / 隔离不适用**：toC 单机单用户，`node:sqlite` 单文件即全部数据。
