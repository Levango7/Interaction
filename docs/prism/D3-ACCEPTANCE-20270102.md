# D3 验收重验记录（2027-01-02）

> 口径（`POSITIONING-toC.md` §4 · `DECISIONS-toC-G1.md` §4.1）：
> **「一个非技术用户能在 10 分钟内装好、用它改一次自己的文件、并看见这次花了多少钱」**
>
> 基线：main `c1251c16`（PR #173 之后）。
> 安装产物：P0-1 `prism-desktop-release.yml` 的 `workflow_dispatch`（run `53189656866`，由同一 main 构建，未签名）——
> `PrismAgent-0.1.0-x64-setup.exe`，121,101,011 B，
> SHA-256 `5c1d5ddfd90b4c8a0ae52b51ac8efafc5f3fec41920831a158355123486d9506`。
>
> 本轮要补的是 UI-6（`FRONTEND-REBUILD.md` §12）没覆盖的两件事：**计时** 与 **花费可见**，并把任务换成
> 「改用户已有的一行」而不是「新建一个文件」。探针在本地 `_probe/d3/`（不入库），本文件只记结论与复现口径。

## 1. 结论

**通过（机制层）**：真实安装器 → 应用内首次配置（含单价）→ 真实模型改已有文件 → 界面显示本次花费，
从启动安装器到花费可见 **26.0 秒**，距 10 分钟红线尚远。
补测：便携版同口径 **27.0 秒**通过（§4.4）；真实静默卸载通过（§4.5）。两条须知见 §5，不因通过而消失。

## 2. 被测对象与真实模型

| 项 | 值 |
|---|---|
| 安装包 | `PrismAgent-0.1.0-x64-setup.exe`（未签名） |
| 便携版 | `PrismAgent-0.1.0-x64-portable.exe`，110,007,516 B，SHA-256 `de7b12e99a5575ee7d879a5d33f68e2ec94882c7844e8d05b6652805fc0e7c31`（未签名） |
| 安装方式 | `setup.exe /S /D=<隔离目录>`（静默；跳过 NSIS 向导页） |
| 模型 | `vercel/alibaba/qwen3.7-flash`，经本机 OpenAI 兼容网关 `http://127.0.0.1:9063/v1`（网关 `/v1/models` 报 `/v1/chat/completions` 与 `tool_call: true`） |
| 单价（应用内填写） | 输入 `0.03` / 输出 `0.13` / 币种 `$`（每百万 token；换算自网关 `/v1/models` 的 `0.00000003` / `0.00000013` USD/token） |
| 隔离 | 安装目录、`APPDATA` / `LOCALAPPDATA`、`--user-data-dir` 全在 `_probe/d3` 与临时目录；未读写用户真实 `%APPDATA%\prism-agent-desktop` |

## 3. 时间线（t0 = 探针进程启动，安装器在 0.6 s 被拉起）

| 节点 | 秒（距 t0） | 说明 |
|---|---:|---|
| installStart | 0.6 | 启动 NSIS 安装器 |
| installExit | 15.6 | **exit 0**（安装器自身耗时 15.0 s）；`Prism Agent.exe` 与 `Uninstall Prism Agent.exe` 落地 |
| homeReady | 19.0 | 启动安装版 exe（隔离 profile），首页可交互；`needsModelSetup=true` |
| modelFormFilled | 20.0 | 「去配置模型」→ 设置页填 Base URL / 模型 / Key / 输入价 / 输出价 / 币种 |
| modelConfigured | 21.0 | 保存 → 内核以真实模型重启，`needsModelSetup=false` |
| runStarted | 21.7 | 发送「改 notes/brief.md 一行」的指令 |
| approvalShown | 24.8 | 审批卡出现：「需要你的许可 · Prism 想修改一个文件 · notes/brief.md」 |
| fileEdited | 25.1 | 点「允许执行」后文件真被改（仅目标那一行） |
| costVisible | 25.1 | 时间线出现「本次花费（估算，以账单为准）」 |

总耗时（`costVisible - t0` 向上取整）：**26.0 s**（`summary.json` 的 `totalSeconds`）。
分段：安装 15.0 s、启动到首页 3.3 s、首页到配置完 2.0 s、发指令到花费可见 3.4 s。

## 4. 三步逐项证据

### 4.1 装好

- `/S /D=<隔离目录>` **exit 0**；目录内出现 `Prism Agent.exe`、`Uninstall Prism Agent.exe`、`resources` 等。
- 安装器生成桌面与开始菜单快捷方式 `Prism Agent.lnk`（测试后已移出，可逆），并写入 HKCU 卸载项
  `DisplayName = Prism Agent 0.1.0`（测试后已删除）。
- 安装版启动后 `window.prismDesktop.bootstrap()` 返回的 workspace 位于隔离临时目录内（断言通过）。

### 4.2 改一次自己的文件

- 工作区预置用户已有文件 `notes/brief.md`（`# 发布计划 / 发布日期 / 负责人 / 风险：支付回归尚未完成`）。
- 发送：「读取 notes/brief.md，把其中「风险：支付回归尚未完成」这一行改成「风险：支付回归已完成复核」，其他内容原样保留。改完告诉我。」
- 审批卡点名 `notes/brief.md`，消费者可见的文案是「需要你的许可 / Prism 想修改一个文件 / 需要确认 notes/brief.md / 拒绝 / 允许执行」。
- 允许后文件真落盘、**仅该行变化**（改前 / 改后逐字节比对，见 `_probe/d3/out/summary.json` 的 `briefBefore` / `briefAfter`）；
  工具为 `workspace_edit`（界面显示「编辑文件 已更新 notes/brief.md · 1 处」）。
- 结果卡：「文件已写好，可以直接打开」+「文件变更 1 项 · 编辑 notes/brief.md」（可看差异并撤销）。
- 全程浏览器 console error **0 条**。

### 4.3 看见这次花了多少钱

- 时间线里 `data-testid="run-cost"` 实际文本（截图见 `_probe/d3/out/05-after-run-cost.png`）：
  **「本次花费（估算，以账单为准） $0.000282」**。
- 金额来源：用户填写每百万 token 的两档单价 + 模型回报的 usage token 数；`estimateCost()` 计算，
  `formatCost()` 自适应精度（`<0.01` 显示 6 位并去尾零）。
- 单价输入位于**首次配置同一张表单**「单价（可选）」：输入价 / 输出价 / 金额币种符号，提示「每百万 token，两档都填才显示估算金额」。
- 两档不全或未填 ⇒ 界面只显示 token 不显示金额（DL-O27「宁可没有也不给假数」），这是设计边界而非缺陷。

### 4.4 便携版（portable）同口径复测

- `PrismAgent-0.1.0-x64-portable.exe` 不安装直接启动；不写快捷方式、不写注册表（运行前后 `lnk` 快照均为空）。
- 同一探针（`D3_APP_EXE=…portable.exe`，跳过安装段），同一网关 / 模型 / 单价。

| 节点 | 秒（距探针启动） | 说明 |
|---|---:|---|
| launchStart | 0.1 | 启动便携 exe（自身解压到 `%TEMP%`） |
| homeReady | 18.4 | 首页可交互（便携解压占约 18 s） |
| modelFormFilled → modelConfigured | 19.5 → 20.4 | 首次配置表单填同样 6 项并保存 |
| runStarted | 21.1 | 同一句「改 notes/brief.md 一行」 |
| approvalShown → fileEdited → costVisible | 25.7 → 26.1 → 26.1 | 审批卡点名 `notes/brief.md`；改后立即显示花费 |

- 总耗时 `totalSeconds`：**27.0 s**；花费显示「本次花费（估算，以账单为准）**$0.000284**」；`notes/brief.md` 仅目标行变化；console error 0。
- 观察：便携版每次启动会在 `%TEMP%` 生成两份解压物（`nsXXXXX.tmp` 载荷目录——前缀 `ns`+1 个随机字母，实测 nsa…nsz 全域出现、
  非只有 nsz/nsq——+ 固定名应用目录 `%TEMP%\3OIYy65I0fTqd9ifxm3V4VKrBtw`）。本轮用 `taskkill` 强制结束后两份都未自动清理（已手工删除）；
  **正常退出（托盘「退出」）同样不清理**：2026-12-28 UI-6 三次人工托盘退出各留一份完整解压物（约 1 GB，即清理脚本首跑清掉的那批），
  三次退出后均无 stub 残留进程——**stub 自身会退出，但不执行解压物清理**。托盘「退出」→ `app.quit()` 是唯一优雅退出路径
  （窗口 `close` / `window.close()` 均为 hide 驻留托盘）；主进程退出时 Electron Tray 析构、通知区图标随进程消失，无托盘残留。
  → 残留清理已入库：`desktop/scripts/clean-portable-temp.mjs`（默认 dry-run，`--delete` 才删；只扫 `%TEMP%` 第一层，
  只删「有 `Prism Agent.exe` 无卸载器」的便携解压目录 + 与之 mtime 配对（±120s）的 NSIS 载荷目录，`Prism Agent.exe` 在跑时不删）。
  首次实跑即扫出 **3 个 2026-12-28 UI-6 便携 e2e 遗留目录**并清掉（解压目录与安装版同体积量级，3 个约 1 GB）；载荷目录误伤防护实测：12-19/12-26 的
  `nszAB74.tmp`（空）/ `nszB322.tmp`（另一应用 LingxiInstaller）均被正确忽略。载荷前缀匹配按实测放宽为 `ns`+1 个随机字母全域（`/^ns[a-z].+\.tmp$/i`）。
- 自动化取「托盘退出」路径的尝试（2027-01-02 复测备忘）：inspector `Runtime.evaluate` 三路全败（CJS `require` 非全局、`process.mainModule`
  为 undefined、动态 import 回调缺失），`process.exit(0)` eval 后主进程未可靠终止；UIA 可定位图标（Win11 溢出飞窗
  `TopLevelWindowForOverflowXamlIsland` 内 `SystemTray.NormalButton`，**UIA Name 为空**——`setToolTip` 未投影成 Name），
  但 `SendInput` / `mouse_event` 注入左右键均无效（Win11 飞窗对合成输入有防御；轨迹移动 + hover 400ms 也不弹菜单）；
  `NotifyIconSettings` 注册表 `IsPromoted=1` 提升图标到可见区在本机 Win11 版本不即时生效。
  ⇒ 托盘退出无法无人值守自动化，最终以 12-28 三次人工退出实测 + 本次启动/强杀两条路径观测交叉定论。

### 4.5 真实卸载（NSIS `/S`）

前置：本机真实 `%APPDATA%\prism-agent-desktop`（22 项）与 `%APPDATA%\agent-workbench`（21 项）下均**没有** `model-key*.enc` / `git-tokens.enc`（只有缓存与偏好），卸载前后两次目录清单逐行一致。

| 步骤 | 结果 | 耗时 |
|---|---|---:|
| `setup.exe /S /D=F:\…\_probe\d3\install-u`（全新隔离目录） | exit 0；19 个条目；桌面 + 开始菜单生成 `Prism Agent.lnk`；HKCU 写入安装键与卸载项 | 13.2 s |
| `Uninstall Prism Agent.exe /S`（从安装目录启动） | 进程 exit 0 | +1.4 s |
| 安装目录消失 | 轮询确认 `dirExists=false`、无残留条目 | +8.7 s（累计 23.2 s） |
| 收尾核对（目录消失 3 s 后） | 两个 `.lnk` 已删；`HKCU\Software\68f24b2a-…` 安装键与 `…\Uninstall\68f24b2a-…` 卸载项均已删；无新 `nsz*.tmp` 残留 | — |

- **未删用户数据**：真实两个 `%APPDATA%` 目录清单在卸载前后完全一致；两个凭据密文文件本就不存在，`customUnInstall` 的 `Delete` 无标的可删。
- **卸载器自身残留**：`%TEMP%\~nsu.tmp\Un_A.exe`（NSIS 卸载器临时副本，约 0.2 MB 级）卸载后仍在，已手工删除。
- 探针踩坑（备忘）：NSIS `/D=` 只认反斜杠路径；传正斜杠会得到 `F:\wtprism-…` 这类坏路径，**卸载器也按坏路径删不掉目录**（但图标与注册项会被删）。用反斜杠路径重装 → 卸载后目录正常删除。

## 5. 须知 / 缺口（未因 PASS 消失）

1. **未签名 ⇒ SmartScreen 未实测**。本轮静默安装（`/S`）绕过了「Windows 已保护你的电脑」提示；
   真实非技术用户双击未签名安装器大概率先撞这个页，这是「10 分钟」口径外最大的不确定项。
2. **「看见花了多少钱」需要用户自己填单价**。应用不内置价表、也不从网关 `/v1/models` 自动取价（网关其实标了价）；
   不填单价的用户只看得到 token。要过 D3 口径，用户得自己知道（或查到）每百万 token 的价目。
3. **测的是「装过一半的机器」**：同一 Windows 账号、临时隔离 profile、无杀软拦截、已知该填什么；不是全新 Windows 账号或干净 VM。
4. **任务很小、模型很快**：点允许到文件改完 0.3 s，不代表复杂任务的时长；本轮只验「闭环能走通」。
5. **便携版 `%TEMP%` 残留（强杀与正常退出 alike）**：强杀后留下两份解压目录；**托盘正常退出同样不清理**（2026-12-28 三次人工退出各留一份完整解压物，
   约 1 GB，且 stub 进程退出但不清理，见 §4.4）。另有卸载器残留 `%TEMP%\~nsu.tmp`（NSIS 自带行为，已清）。两份解压物由
   `desktop/scripts/clean-portable-temp.mjs` 常规兜底（dry-run 默认、进程在跑时不删、载荷前缀按实测放宽为 `ns`+1 个随机字母全域）。
6. **真实卸载只做了「无凭据」旁证**：卸载器「删真实 userData 里的 `model-key*.enc` / `git-tokens.enc`」这条逻辑，因为本机真实目录里没有这两个文件，**未在含真实 Key 的 profile 上实测**。

## 6. 与既有记录的关系

- 补的是 `FRONTEND-REBUILD.md` §12（UI-6）缺的**计时**与**花费可见**，并把任务从「新建 notes/summary.md」换成
  「改已有 notes/brief.md」（`workspace_edit`）。
- 未改产品代码；本轮是纯验收。复现需要三样外物：未签名安装包、可用的 OpenAI 兼容网关（含 `/v1/chat/completions` 流式 usage）、
  以及探针脚本 `_probe/d3/verify-d3.mjs`（本地 gitignore 目录，不入库）。

## 7. 复现口径（本机）

```bash
# 前置：本机 OpenAI 兼容网关在 127.0.0.1:9063（/v1/models 可取到模型与单价）
D3_SETUP_EXE=".../PrismAgent-0.1.0-x64-setup.exe" \
D3_MODEL_BASE="http://127.0.0.1:9063/v1" \
D3_MODEL_NAME="vercel/alibaba/qwen3.7-flash" \
D3_MODEL_KEY="local-gateway" \
D3_PRICE_IN="0.03" D3_PRICE_OUT="0.13" D3_CURRENCY='$' \
node _probe/d3/verify-d3.mjs

# 便携版：同一脚本，跳过安装段
D3_APP_EXE=".../PrismAgent-0.1.0-x64-portable.exe" D3_OUT=".../_probe/d3/out-portable" node _probe/d3/verify-d3.mjs

# 真实安装 → 真实卸载
D3_SETUP_EXE=".../PrismAgent-0.1.0-x64-setup.exe" node _probe/d3/verify-uninstall.mjs
```

输出末尾的 `SUMMARY {...}` 含全程 `marksSeconds`、`briefBefore/briefAfter`、`costText`、`consoleErrors`；
截图 `01-home-first-run.png` … `05-after-run-cost.png` 同目录 `_probe/d3/out/`。
