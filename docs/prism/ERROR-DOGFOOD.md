# Prism 真实模型异常路径 dogfood（ERR-1，2026-12-28）

> 基线：main `400f58df`（含 UI-0..UI-6 与 PR #142）。
> 工作树：`F:\wt\prism-error-dogfood`，分支 `feat/prism-error-dogfood`。
> 范围：真实模型 + 真实内核 + 真 Chrome 的失败/重试/错误提示路径；本轮不改 Provider 协议、重试语义或审批。

## 1. 方法

- 用与真实任务验收同一套真浏览器 harness：真 Chrome（CDP）→ Prism 内核（`agent/server/dist`）→ 模型端点。
- 启动时通过环境变量制造故障：
  - `AGENT_MODEL_TIMEOUT_MS=1500`：模型响应超时；
  - `AGENT_MODEL_BASE_URL=http://127.0.0.1:9/v1`：端点拒绝连接（断网）；
  - `AGENT_MODEL_BASE_URL=http://127.0.0.1:3425/v1/not-a-real-endpoint`：真实网关返回 HTTP 404；
  - 本机故障代理：前 2 次 chat 请求返回 503 + `retry-after: 1`，第 3 次转发到真实网关（期间网关本身返回 401），或第 3 次返回本地确定性 SSE；
  - 本机 SSE 切断：发送半截内容后 destroy socket；
  - 本机规则式 SSE mock：第 1 次返回 `workspace_read notes/missing.md` tool_call，第 2 次返回最终文本。
- 真实模型为 `auto/flint-v1.1:free`（本机网关 `http://127.0.0.1:3425/v1`，`demo:false`）；运行中途该免费路由开始返回 401 / OpenRouter 429，因此重试成功与工具失败这两个**需要模型继续产出**的场景改用本地确定性 SSE 服务；不把 mock 当真实模型结果。

## 2. 基线发现（修复前）

| 场景 | 复现 | 修复前界面显示 |
|---|---|---|
| 真实模型超时 | `AGENT_MODEL_TIMEOUT_MS=1500`，真实请求 1.5 秒被中止 | `model timeout`（英文） |
| 端点拒绝连接 | base=`127.0.0.1:9`；重试耗尽后 `run.failed` | `fetch failed`（英文） |
| 真实网关 HTTP 404 | base=`http://127.0.0.1:3425/v1/not-a-real-endpoint` | `model request failed: HTTP 404 {"error":{"code":null,"message":"magpie serves /v1/chat/completions …"}}`（整段英文 + 网关路由清单） |
| 503 重试后上游 401 | 故障代理前两次 503（`retry-after:1`，日志记录 `calls=3`、间隔约 1.0s），第三次真实网关返回 401 | `model request failed: HTTP 401 {"error":{"message":"xkiro: Invalid or disabled ClientApiKey…"}}` |

四个场景均无 console.error，运行结束后都显示「上次运行未完成，可以从停下的地方继续。继续运行」。

原始日志（本地 `_tmp/prism-error-dogfood/`）：`timeout.log`、`offline.log`、`http-error.log`、`retry.log`、`retry-401-gateway.log`。

## 3. 修复

`agent/web/src/lib/errorMessage.ts`：

- 新增 `modelErrorMessage()`：识别 `model timeout` / timeout abort、`model request failed: HTTP <status>`、`model error:`、空响应；
  - 401/403 → 「模型服务鉴权失败，请检查 API Key 或权限设置」
  - 404 → 「模型服务地址或模型不存在，请检查 Base URL 与模型名」
  - 429 → 「模型服务限流或额度不足，请稍后重试」
  - 5xx → 「模型服务暂时不可用，请稍后重试」
  - 其他 HTTP → 「模型请求失败（HTTP N），请稍后重试」
  - timeout → 「模型响应超时，请检查网络后重试」
  - 流内模型错误 / 空响应 → 「模型服务返回错误，请稍后重试」/「模型返回了空响应，请稍后重试」
- 网络错误 pattern 增补 Node/undici 措辞：`fetch failed`、`ECONNREFUSED`、`ECONNRESET`、`ENOTFOUND`、`EAI_AGAIN`、`ETIMEDOUT`、`socket hang up`、`network is unreachable`；并让 **字符串入口**（`run.failed.message` 就是字符串）也走同一映射，而不再只处理 `Error` 实例。
- 不再把供应商 JSON/密钥/内部路由直接显示给用户；原始错误仍留在内核事件/日志中供诊断。
- 新增 3 组单测（`agent/web/tests/error-message.test.ts`，共 6 条通过）：模型超时/Node 网络错误、HTTP 各状态及不泄露供应商原文、流内错误/空响应。
- 未改内核/模型重试/审批：`model-retry`、`auto-resume`、`circuit-breaker` 等现有测试保持通过。

## 4. 修复后复验

| 场景 | 结果 |
|---|---|
| 超时（本机挂起端点 + 1500ms timeout） | 界面显示「模型响应超时，请检查网络后重试」；resume banner 正常；无 console.error |
| 端点拒绝连接（base=`127.0.0.1:9`） | 界面显示「网络连接失败，请检查网络后重试」；无 console.error |
| 真实网关 HTTP 404（错误路径） | 界面显示「模型服务地址或模型不存在，请检查 Base URL 与模型名」 |
| 503×2 重试后真实网关 401（`retry-401-gateway.log`） | `calls=3`、间隔 `[0,1024,1017]ms`；界面显示「模型服务鉴权失败，请检查 API Key 或权限设置」 |
| 503×2 后确定性 SSE 成功（`retry-mock.log`） | `calls=3`、间隔 `[0,1023,1006]ms`；进度正常走完，最终回答「重试恢复成功」，无错误横幅 |
| 工具失败（本地规则 SSE：`workspace_read notes/missing.md`） | 工具组显示「执行过程已完成 1 步 · 1 步失败」，模型随后回答「文件不存在，我没有修改任何文件。」，无 run 级错误 |
| 模型流中途断开（本机 SSE 半截后 destroy） | 界面显示「网络连接失败，请检查网络后重试」，resume banner 正常 |

材料：`timeout-fixed/`、`offline-fixed/`、`http-404-fixed/`、`http-401-fixed/`、`retry-mock/`、`tool-failure/`、`stream-drop/` 下的 `state.json` 与截图，及对应 `*.log`。

## 5. 验证

- `tsc --noEmit`、`tsc -p tsconfig.test.json` 通过；**web 38 files / 262 tests pass**（其中 error-message 6 条）。
- `vite build` 通过；官方 mock 浏览器 E2E 在重建后的 bundle 上 **PASS**。
- `npm run lint`（agent）：0 errors / 6 既有 warnings；breakpoints 63 文件 / 28 处全部登记。
- Server 无改动；沿用 main 的 454 tests。

## 6. 环境说明与边界

- 真实免费模型网关在 dogfood 期间变得不可用：`auto/flint-v1.1:free` 返回 `401 xkiro: Invalid or disabled ClientApiKey`，OpenRouter 免费路由返回 `429 insufficient_quota`。这是外部配额/凭据变化，不是 Prism 回归；没有修改用户任何模型配置或密钥。
- 因此「真实模型超时」（复验前）与「真实网关 404 / 401」是真实调用结果；**超时后的最终文案复验**用本机挂起端点，**重试成功与工具失败**用确定性本地 SSE 补足，不把它们冒充成真实模型结果。
- 重试期间界面仅显示通用的「Agent 正在思考」；本轮没有新增「第 N 次重试」进度事件（属于体验增强，非本次错误映射修复；模型层的重试次数与 Retry-After 已按原行为工作）。
- 未新增自动重试逻辑、未改错误协议字段；不覆盖 provider 返回的限流 header 以外的各种非标准 SSE 解析异常。
