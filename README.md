# 棱镜 Prism Agent

> **面向个人用户的本地优先 Agent 应用**：在你的电脑上真正读、改、跑——数据与凭据留在本机。
>
> 落地页：<https://levango7.github.io/Interaction/>

## 现状

- **Prism Agent**（Windows 桌面版 v0.1.0）处于内测阶段：安装包尚未签名，暂未公开发布下载。
- 本地内核、Web 界面、CLI 与 Windows 桌面壳已可运行；内核与主要能力见下。
- 旧产品「Agent 工坊 v3.7.156」已下线并归档（tag `v3.7.156`、`archive/gh-pages-final`），旧站不再提供访问。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `agent/` | Prism 内核（`server/`，Node + TypeScript + SQLite）、Web 界面（`web/`）、CLI（`cli/`）、评测（`eval/`）——见 [agent/README.md](agent/README.md) |
| `desktop/` | Electron 桌面宿主：内核托管、模型配置、托盘、自启、自动更新检查——见 [desktop/README.md](desktop/README.md) |
| `site/` | 落地页（单文件零依赖，`prism-site.yml` 发布到 `gh-pages`） |
| `docs/prism/` | 定位、契约、路线图、决策：先读 [POSITIONING-toC.md](docs/prism/POSITIONING-toC.md)，接口见 [CONTRACT.md](docs/prism/CONTRACT.md) |
| `docs/demand-ledger.md` | 需求与状态台账（唯一状态源） |
| `docs/agent-board.md` | 多会话协作占用板（只追加） |
| `scripts/` | Prism 相关工具：`agent-browser-e2e.mjs`、`agent-desktop-e2e.mjs`、`lint-agent-breakpoints.mjs`、`claim-check*.mjs`、`ledger-quarterly-review.mjs`、`watch-runs.mjs` |

## 快速开始

运行环境：Node.js ≥ 22.13（或 24）。

### 内核 + Web 界面

```bash
cd agent
npm install
npm run dev
```

- 内核：`http://127.0.0.1:18787`
- 界面（Vite）：`http://127.0.0.1:5173`

生产式运行：

```bash
cd agent
npm run build
npm start
```

没有配置模型 Key 时，内核以演示模型 `prism-demo` 运行，审批与持久化链路可离线走通。
模型配置通过环境变量（`AGENT_MODEL_*`）或桌面版设置页完成，详见 [agent/README.md](agent/README.md)。

### 桌面版（Windows）

```bash
cd desktop
npm install
npm start        # 开发态启动
npm run dist     # 打 NSIS 安装包 + 便携版（输出到 desktop/dist/）
```

打包与验收说明见 [desktop/README.md](desktop/README.md)。

## 验证与 CI

- `prism.yml`：每次 push / PR 跑 typecheck ×4、ESLint、server + web 测试、build、CLI 测试与 smoke、eval 套件、桌面脚本测试、真浏览器 CDP 端到端。
- `prism-desktop-release.yml`：`prism-agent-v*` tag 触发版本校验、Windows 打包与 draft Release。
- `prism-site.yml`：`site/**` 变化时把落地页发布到 `gh-pages`。

本地常用：

```bash
cd agent
npm run typecheck
npm run lint
npm run test
```

## 产品边界

- 单机单用户、本地优先；不做多租户、团队协作或云 IDE。
- 自带模型 Key（BYOK），不代付、不建账户体系。
- 写操作必过审批：默认 `ask`（逐次审批），另有 `read-only` / `plan` / `acceptEdits` 四档；`shell_run` 在任何档位都需审批。

## 许可

MIT License
