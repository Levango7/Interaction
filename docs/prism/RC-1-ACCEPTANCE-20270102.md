# RC-1 发布候选验收记录（2027-01-02）

> 目标：对**最新 main** 的未签名桌面产物做发布候选预检——只验证「构建 / 产物 / D3 核心闭环 / 清理与卸载 / 发布阻塞」，**不打 tag、不创建 Release、不发布**。
>
> 基线：main `435a763b`（PR #184 回执后）。
> 预构建：`prism-desktop-release.yml` `workflow_dispatch`（run `53239698944`，ref `main`，2027-01-02）。
> 产物构建提交：`435a763bc77fac2c0e125d4455bd1b60f0413dec`；构建时间 `2027-01-02T03:09:24.964Z`（见 `RELEASE_NOTES.md`）。

## 1. 产物与完整性

| 产物 | 大小 | SHA-256 | Authenticode |
|---|---:|---|---|
| `PrismAgent-0.1.0-x64-setup.exe` | 121,112,289 B | `67904333cb8cc116cb97b738e7d48600394866569ad013a6c54c52c73c4a9f18` | `NotSigned` |
| `PrismAgent-0.1.0-x64-portable.exe` | 110,018,681 B | `4b27b3fcf252c935937668319f5b8d53afba349bda18d3cdd3c12c9bf164a396` | `NotSigned` |

- 两个 SHA-256 均用 `Get-FileHash` 复算，与 `SHA256SUMS.txt` 及 `RELEASE_NOTES.md` 一致。
- 两产物 `FileVersion` / `ProductVersion` 均为 `0.1.0`；`RELEASE_NOTES.md` 明确标注「未签名构建」。
- 工作流只走 `workflow_dispatch` 分支：只上传 artifact，不创建 Release。

## 2. D3 核心闭环复验（最新 RC 产物）

口径沿用 `D3-ACCEPTANCE-20270102.md`：真实安装/便携产物 → 隔离 profile 首次配置模型与单价 → 真实模型修改已有 `notes/brief.md` 一行 → 审批 → 界面显示本次花费。

模型网关 `http://127.0.0.1:9063/v1`，模型 `vercel/alibaba/qwen3.7-flash`，单价输入 0.03 / 输出 0.13 USD / 百万 token，币种 `$`。

### 2.1 安装版

- `verify-d3.mjs` 完整端到端：**PASS**，`totalSeconds = 30.2`（安装器启动到花费可见）。
- 节点：installExit `17.3s` → homeReady `21.6s` → modelConfigured `23.7s` → runStarted `24.4s` → approvalShown `28.9s` → fileEdited / costVisible `29.2s`。
- 花费显示：`本次花费（估算，以账单为准） $0.00028`。
- `notes/brief.md` 仅目标行由「风险：支付回归尚未完成」变为「风险：支付回归已完成复核」；`consoleErrors = []`。
- 过程记录：探针首轮在保存配置前的 `Page.captureScreenshot` 遇到 CDP 30s 超时（页面已进入模型配置页）；同一已安装 exe 以隔离 profile 重跑应用侧通过（36.0s、`$0.000287`），随后完整安装端到端重跑通过（30.2s）。这是探针截图调用超时，不是产品失败。

### 2.2 便携版

- `verify-d3.mjs`（`D3_APP_EXE=…portable.exe`）：**PASS**，`totalSeconds = 24.8`。
- 节点：homeReady `16.0s` → modelConfigured `18.0s` → runStarted `18.6s` → approvalShown `23.6s` → fileEdited / costVisible `23.9s`。
- 花费显示：`$0.00028`；文件只改目标行；`consoleErrors = []`。

## 3. 便携残留清理与卸载

- **清理脚本**（最新 main 的 `desktop/scripts/clean-portable-temp.mjs`）：
  - 默认 dry-run 对刚产生的残留判定「太新/未配对」而保留（安全侧）。
  - 用 `--min-age-minutes=0` dry-run 验证：命中本次便携版产生的 1 个 `portable-extract` + 1 个按 mtime 配对的 `nsis-payload`；其余 5 个无 Prism 解压目录配对的 `ns*.tmp`（可能属于其它应用）保留。
  - `--min-age-minutes=0 --delete` 实删 2/2（本次测试残留），5 个未配对目录未动；删除后两目录均不存在。
- **静默卸载**（安装版）：`Uninstall Prism Agent.exe /S` exit 0；安装目录消失；桌面与开始菜单 `Prism Agent.lnk` 均移除；真实 `%APPDATA%\prism-agent-desktop` / `agent-workbench` 目录保留。真实目录中无 `model-key*.enc` / `git-tokens.enc`，因此「删除真实凭据」分支仍未实测。

## 4. 发布阻塞清单

1. **签名 / SmartScreen**：产物 `NotSigned`；仓库无签名 secrets（`CSC_LINK` / `CSC_KEY_PASSWORD` 或 `WIN_CSC_*`）。真实非技术用户双击未签名安装器会先遇到 SmartScreen，本轮静默安装未覆盖。
2. **正式发布动作未做**：没有 `prism-agent-v*` tag / Prism Release（最新 GitHub Release 仍是旧工坊 `v3.7.156`）；`prism-agent-v0.1.0` 需在提供证书并获得发布授权后打 tag（会创建 draft Release，仍需人工核对发布）。
3. **干净环境未验**：本轮仍是同一 Windows 账号 + 临时隔离 profile；不是全新 Windows 账号或干净 VM。
4. **自动更新链未验**：应用内「检查更新」只查已发布 Releases；目前没有 Prism 已发布 Release，草稿 Release / 发布后自动更新链路未实际走过。
5. **凭据卸载未验**：真实 profile 里没有 `model-key*.enc` / `git-tokens.enc`，卸载器的凭据清理分支未实测。
6. **D3 体验边界仍在**：单价仍需用户手工填写（不内置价表、不自动取价）；便携清理脚本是 CLI（默认 dry-run），未做成应用内按钮/自动清理。
7. **云端真实 provider 未验**：CLOUD-GIT-4 的 commit/push 只在本机 bare repo + 真实执行器上验证，真实 GitHub/GitLab/Gitee token 推送仍需人工验证。

## 5. 结论

**最新 main `435a763b` 的未签名 RC 通过机制层验收**：产物可下载且哈希一致、安装版/便携版 D3 闭环分别 30.2s / 24.8s 通过、花费可见、清理与卸载按预期工作。  
**当前不能对外公开发布**：阻塞项是签名证书 / SmartScreen、正式 tag + Release 授权、干净 VM 与真实凭据卸载验证、自动更新发布链路。上述需要用户/外部条件，不在代码层继续堆功能解决。

## 6. 本机证据（不入库）

- 产物与清单：`F:\wt\rc1-dl\artifact\{PrismAgent-0.1.0-x64-setup.exe,PrismAgent-0.1.0-x64-portable.exe,SHA256SUMS.txt,RELEASE_NOTES.md}`
- D3 结果：`F:\wt\rc1-d3\out-install-2\summary.json`（安装版）、`F:\wt\rc1-d3\out-portable\summary.json`（便携版）、`F:\wt\rc1-d3\out-install-app\summary.json`（重试）
- 清理日志：`F:\wt\rc1-d3\cleanup-dryrun-0.log`、`F:\wt\rc1-d3\cleanup-delete.log`
- 探针脚本来自本机 `_probe/d3/verify-d3.mjs`（未入库；D3 验收文档记录其口径）。
