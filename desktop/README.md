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
npm run dist     # 产出 NSIS 安装包 + 便携版
```

> **第 ② 步是本仓库自己的验证资产**，它跑的是**桌面端真正依赖的那几条机制**，
> 不需要 Electron 二进制，因此可以在任何装了 Node 的机器上先跑一遍。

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
| `npm run prebuild` 全流程 | ✅ **实测通过**（内核 + 界面 + 工坊页面注入态拷贝；**失败必自动还原源码态**） |
| Electron 主进程 / preload / 托盘 / 窗口 | ⚠️ **本机未运行过** —— 本机没有 Electron 二进制（`electron/node_modules` 不存在）且无网络下载。代码经 `node --check` 语法校验，但**未在真机启动过** |
| `npm run dist` 打包（NSIS 安装包 + 便携版） | ⚠️ **未验证** —— 同上，需要联网装 electron-builder |
| **工坊窗口打开**（桌面版加载工坊页面） | ⚠️ **未接完** —— 工坊页面已进 `desktop/build/`（注入态），但桌面版**还没打开它**（主窗口仍是内核 React 控制台） |
| **旧 preload 契约复刻**（`electronAPI.chat` 等） | ⚠️ **未做** —— 工坊页面一旦打开，其自带 AI 面板会缺功能（需搬旧 `electron/main.js` 的模型代理） |
| **内核调用真实工坊场景工具** | ⚠️ **未在 Electron 里跑过** —— 本机只用**假宿主**验证了协议面 |

> **一句话**：**服务端那一半是真跑通的；Electron 那一半是「照着旧壳写完并做了语法校验」，但没有在本机跑起来。**
> 第 ③ 步在有网络的机器上跑一遍就能把这两项从 ⚠️ 变成 ✅。

---

## 5. 用户路径（toC 最关键的一段）

```
装上 → 双击
      → 内核自启（demo 模型，立刻可用，不联网也行）
      → 首次运行弹出「接入你的模型」窗口
      → 填 Base URL / 模型 / API Key → 保存
      → 内核重启（换端口换令牌）→ 主窗口自动接上真实模型
```

- **API Key 不进渲染进程**：只在主进程与系统密钥库之间流动，用 safeStorage 加密后落 userData。
  渲染进程只能读到「有没有配 Key」这个布尔值。
- **代码托管 token 同一套纪律**：GitHub / GitLab / Gitee 的访问令牌经 IPC 交主进程，
  safeStorage 加密为 `git-tokens.enc`（0600，fail-closed），启动/重启内核时由主进程
  回填给内核；渲染进程读不回明文。浏览器态（无桌面壳）只存在内核进程内存里，重启即失效。
- **拿不到系统加密能力就不存**（fail-closed）：宁可保存失败，也不把 Key 写成明文文件。
- **卸载保留数据、只清凭据**：配置、工作区与数据库都在 `app.getPath("userData")` 下，NSIS 配了
  `deleteAppDataOnUninstall: false`，卸载**不删**工作区文件、数据库与历史记录；
  `scripts/nsis/installer.nsh`（`build.nsis.include`）在卸载时只删凭据文件 `model-key.enc` /
  `git-tokens.enc`，卸载欢迎页写明数据保留位置与彻底删除方式。需要彻底清除时，请在卸载后手动删除
  `%APPDATA%\prism-agent-desktop` 与旧工坊数据目录 `%APPDATA%\agent-workbench`（如存在）；若用
  `PRISM_LEGACY_USER_DATA` 指向了自定义目录，手动删除该目录下的 `model-key.enc` / `git-tokens.enc`。
- **「先用演示内核」也是一条正经出路**：不填 Key 也能把会话、工具、审批全链路跑通。

---

## 5. 场景桥：工坊的数据不用迁移

> **这是「让已有用户在自己的工坊里就能用上 agent」的关键机制。**

工坊的场景能力（任务 CRUD、资料库、记录、搜索、报表…）**实现在页面里**，操作的是页面自己的
`localStorage`。要让内核用上它们，两条路：

| | 做法 | 代价 |
|---|---|---|
| ① 迁移 | 把工坊数据搬进内核，工具重写 | 用户数据搬迁 + 旧工具重写，**风险最高** |
| ② **桥** ✅ | **让内核调用页面里的工具** | 数据原地不动，工具不重写 |

选了 ②。三段：

```
工坊页面（src/prism-scene-bridge.js）
   │  ① 把 16 个场景域工具的描述登记给宿主
   │     （复用 ai-tools.js 已有的 TOOLS schema，不手写第二份）
   ▼
桌面主进程（desktop/lib/scene-bridge.js）
   │  ② loopback 工具服务：/list 列目录、/invoke 执行
   │     每次启动换新令牌 + 只允许已注册工具的白名单
   ▼
Agent 内核（external-tools.ts）
      ③ 启动时拉目录（宿主不可达不阻断启动）+ 每 10s 刷新
         调用时回调宿主执行，失败结构化回传给模型
```

**已有用户的数据原地可见**：桌面版 `app.setPath("userData", 旧工坊的 userData)`
（可用 `PRISM_LEGACY_USER_DATA` 覆盖）—— 工坊数据在 Electron localStorage 里，
**不共用 userData 就只有一个空工坊**。

破坏性工具（`create_task` / `delete_task` / `add_record` / `export_data` 等）标
`requiresApproval`，由**内核的审批闸门**把关（绑定参数哈希）—— 页面侧不再做第二道确认。

---

## 6. 目录

```
desktop/
  main.js                    主进程：内核子进程 / 窗口 / 托盘 / 凭据 / 外链守卫
  preload.js                 contextBridge 暴露的最小 API
  lib/
    kernel-host.js           内核子进程生命周期（启动 / 健康检查 / 重启 / 停止）
    model-config.js          safeStorage 存模型配置（fail-closed）
    tray-icon.js             内联生成托盘图标（零外部文件依赖，源自旧壳）
  resources/
    onboarding.html          模型接入窗口（模型配置的唯一表单）
  scripts/
    prebuild.mjs             构建内核 + 界面 + esbuild 打包内核 + 拷贝进打包目录
    smoke-kernel.mjs         冒烟（不需要 Electron）
    nsis/installer.nsh       卸载自定义：只清凭据 + 欢迎页提示（build.nsis.include）
  web/dist/                  界面产物（构建生成，不入库）
  resources/kernel/          内核产物（构建生成，不入库）
```

---

## 7. 已知边界

- **旧工坊（`agent-workbench.html`）与本桌面版是两件事**：前者是单文件个人工作台（浏览器/PWA/旧 Electron），
  后者是 Agent 内核的桌面宿主。桌面版**不含**工坊的场景数据模型与仪表盘。
- **定时任务目前只登记不执行**（内核侧能力边界，见 `agent/README.md`）。
- **多用户 / 隔离不适用**：toC 单机单用户，`node:sqlite` 单文件即全部数据。
