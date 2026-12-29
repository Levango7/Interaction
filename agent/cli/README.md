# Prism CLI 宿主

通过**与 Web 端同一套 HTTP/SSE 契约**（`docs/prism/CONTRACT.md` §2）驱动 Prism 内核的终端宿主。
不复制内核逻辑——只起会话、发消息、流式读事件、审批、中断。

- 客户端实现：`lib/client.mjs`（零依赖，Node 内置 `fetch`）。
- 冒烟脚本：`smoke.mjs`（起真内核 + 跨端互通 + 审批/取消请求形状）。

## 运行

```bash
# 内核需已在跑（桌面/Web/任意宿主均可，同一内核）
node agent/cli/prism.mjs health
node agent/cli/prism.mjs sessions
node agent/cli/prism.mjs new --title "demo"
node agent/cli/prism.mjs send <sessionId> "帮我把 README 抄一份到 notes.md"
node agent/cli/prism.mjs stream <sessionId>
node agent/cli/prism.mjs approve <approvalId>        # 或 --reject
node agent/cli/prism.mjs cancel <runId>
node agent/cli/prism.mjs tools
node agent/cli/prism.mjs context <sessionId>
node agent/cli/prism.mjs chat "计划：列三件事"        # 新会话+发送+流式+交互审批
```

`send`/`chat` 支持（与内核契约同名，CLI 会校验并随请求发送）：
`--model <name>`、`--permission-mode <ask|read-only|plan|acceptEdits>`、
`--mode <code|work|design>`、`--reasoning-effort <low|medium|high>`、
`--context-limit <正整数>`。`--help`/`-h` 会打印全部命令；未知选项会直接报错、不发请求。
`chat` 在本次 run 到达 `run.completed/run.failed/run.cancelled` 后退出；非交互 stdin 关闭时，
待审批按拒绝处理，不会永远卡在提示符上。

## 配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `PRISM_BASE_URL` | `http://127.0.0.1:18787` | 内核地址 |
| `PRISM_AUTH_TOKEN` | 无 | Bearer 令牌（仅内存）。内核 loopback 未显式设 `AGENT_AUTH_TOKEN` 时首次启动自动生成并写入 `.agent-token`；把它传给 CLI 或使用显式 `AGENT_AUTH_TOKEN` |

## 冒烟

```bash
node agent/cli/smoke.mjs   # 退出码 0 = 全过
node --test agent/cli/cli.test.mjs   # 真实 CLI 子进程 + mock 内核：参数/send/context/approve/chat 退出/EOF 审批
```

## 边界

- CLI 是**宿主**，不是第二套 agent 逻辑；所有工具语义/审批/路径安全由内核强制。
- `chat` 的交互审批从 stdin 读 `y/N`，其余命令非交互。
- 会话与 Web 端互通：同一内核下，CLI 建的会话在 Web 端可见，反之亦然。
- **还不能自动发现桌面内核**：桌面端内核用随机端口，token 只通过 IPC 交给渲染进程；
  CLI 没有桌面握手/发现协议。当前请通过 `PRISM_BASE_URL`/`PRISM_AUTH_TOKEN` 连一个自行启动的
  server（或由桌面将来公开的本地连接信息），不要把这里理解为已经能从桌面一键接入。
