# Prism Agent 桌面发布流水线（2026-12-28）

> 基线：main `400f58df`
> 分支：`feat/prism-release-pipeline`（worktree `/f/wt/prism-release-pipeline`）
> 目标：桌面版从「本机能打出一个安装包」升级为「可重复的自动化发布链」——
> tag 校验、产物清单/校验和、draft Release、依赖锁定，以及一次**真实的跨版本升级验证**。

## 1. 为什么做这件事

此前 `npm run dist` 只在本机可用（且无 lockfile，依赖解析随环境漂移）；发布只能靠手工拷贝 exe，
没有校验和、没有发布说明模板、没有「tag 与版本对齐」的强制门。要走向可对外分发，
缺四块：**自动化构建**、**产物完整性**、**发布动作的安全默认**、**升级路径实证**。

## 2. 交付物

| 交付物 | 说明 |
|---|---|
| `.github/workflows/prism-desktop-release.yml` | Windows 发布流水线（详见 §3） |
| `desktop/scripts/check-release-tag.mjs` | tag↔版本一致性校验（CLI + 可导入函数） |
| `desktop/scripts/release-manifest.mjs` | 生成 `SHA256SUMS.txt` + `RELEASE_NOTES.md`，产物缺失/体积异常/tag 不匹配即失败 |
| `desktop/package-lock.json` | 首次锁定 desktop 依赖（electron 44.13.3 / electron-builder 26.18.0），workflow 改用 `npm ci` |
| `desktop/scripts/test-release-tag.mjs` / `test-release-manifest.mjs` | 上述两个脚本的单元测试（不依赖 Electron/网络） |
| `.github/workflows/prism.yml` | 追加发布脚本单测门禁腿 |
| `desktop/README.md` | 发布流水线使用说明 |

### 2.1 tag 约定（强制）

- 桌面发布 tag **必须**是 `prism-agent-v<version>` 且与 `desktop/package.json` 的 `version` 完全一致；
- 旧工坊 `v3.7.x`、裸版本号、双前缀、prerelease 后缀非法（`0.1.0-beta.1` 合法）一律拒绝；
- 应用内「检查更新」只匹配 `prism-agent-v*`，与发布 tag 同源，不会看到旧工坊 Release。

### 2.2 签名口径（如实，不冒充）

- 仓库 Secrets 配置 `CSC_LINK` + `CSC_KEY_PASSWORD`（或 `WIN_CSC_LINK` + `WIN_CSC_KEY_PASSWORD`）时
  才签名；两值缺一即视为未配置；
- 未签名构建在 `RELEASE_NOTES.md` 明确写「未签名构建」并附 SmartScreen 提示；
- workflow 里显式 `unset` 四个签名变量后才构建，避免「半个 secret」造成的不确定行为。

## 3. 工作流行为

| 触发 | 行为 |
|---|---|
| `workflow_dispatch`（任意分支） | 单测 → `npm ci`（agent + desktop）→ 构建 setup/portable → 生成清单 → 上传 artifact。**不创建 Release**，用于发布前演练 |
| push tag `prism-agent-v*` | 先跑 tag↔版本校验（不一致直接失败）→ 同上构建 → 上传 artifact → 创建 **draft** GitHub Release（`prerelease` 按 version 是否含 `-` 判定） |

draft Release **不会被应用内「检查更新」看到**（只读查询已发布 Release）；人工核对产物、
SHA-256 与签名状态后再发布。产物 artifact 保留 30 天。

## 4. 本地验证（全绿）

- `node --test desktop/scripts/test-release-tag.mjs`：tag 解析/一致性/CLI 退出码全过
- `node --test desktop/scripts/test-release-manifest.mjs`：清单生成、签名文案、缺产物/体积异常/tag 不匹配失败、SHA-256 与 Node crypto 一致性全过
- `desktop/package-lock.json` 用 `--registry=https://registry.npmjs.org` 生成（不用本地镜像源），`npm ci` 本机 284 包装齐
- 真实产物走了一遍 manifest：`PrismAgent-0.1.0-x64-setup.exe`（121,097,866 B，sha256 `e9bbdd02…753709`）、`PrismAgent-0.1.0-x64-portable.exe`（110,003,510 B，sha256 `a631130b…72376`）

## 5. 跨版本升级实证（0.1.0 → 0.1.1，本机 Windows）

流程：装 0.1.0 → 放数据/凭据探针 → 升级安装 0.1.1 → 启动验证 → 卸载验证。

| 检查 | 结果 |
|---|---|
| 旧版静默安装（0.1.0） | exit 0，DisplayVersion=0.1.0 |
| 放置探针 | userData 下 `upgrade-probe-20261228.txt`（数据）+ `model-key-upgrade-probe-20261228.enc`（凭据） |
| 升级安装（0.1.1，不卸旧版直接覆盖） | exit 0，DisplayVersion=0.1.0→**0.1.1** |
| 升级后数据 | `data/agent.db` SHA-256 升级前后**完全一致**；数据探针保留 |
| 升级后凭据 | 凭据探针文件保留（升级不删凭据，用户无需重填 Key） |
| 升级版启动（CDP 真窗口） | `version=0.1.1`、`isDesktop=true`、主界面/输入框渲染、页面异常与 console error 均为 0 |
| 静默卸载 0.1.1 | exit 0；安装目录删除；**数据探针 + agent.db + workspace 保留**；凭据探针 `.enc` 被自定义卸载脚本清除（符合「卸载保留数据、只清凭据」语义） |

结论：**升级与卸载的用户数据语义符合设计**——升级不动凭据与数据库，卸载只清凭据保留数据。

## 6. 发布操作步骤（SOP）

1. 提升 `desktop/package.json` 的 `version`，合并到 main；
2. 推送 tag `prism-agent-v<version>`；
3. 等 `Prism Desktop Release` 完成（tag 校验失败会在 1 分钟内红）；
4. 在 GitHub Release 草稿核对：产物两个 exe、`SHA256SUMS.txt`、签名状态行；
5. 手动发布（draft → publish）；之后应用内「检查更新」即可发现新版本；
6. 若需签名：先在 Secrets 配好证书再推 tag（或对同一 tag 重跑）。

## 7. 边界与未做项（如实）

- 构建产物当前**未签名**（无证书），SmartScreen 会告警；签名后此条自动消失；
- draft Release 的发布动作保持**人工**——不自动 publish 是刻意设计（发布是对外动作）；
- 升级验证在本机完成一次 0.1.0→0.1.1；未覆盖「跨多个版本跳跃升级」（无历史版本存量，无从测起）。
