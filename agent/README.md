# Prism Agent · Kernel v1

This directory is the new agent application slice. It is intentionally separate from the
legacy single-file `agent-workbench.html` so the old product stays usable while the kernel
and UI are rebuilt around a real backend.

## Why this shape

The legacy app runs the agent loop inside the browser page. That makes sessions, tools,
approvals and model calls hard to reuse from a CLI, Electron or another host. The target
architecture is:

```
React UI (host)  ──HTTP + SSE──▶  Agent Kernel (single source of truth)
                                      │
                         ┌────────────┼────────────┐
                         ▼            ▼            ▼
                    Model adapter  Tool registry  SQLite store
                                      │
                                Approval gate
```

- **One kernel**: the loop, tool registry, approval state and event log live in the kernel,
  not in the UI.
- **Host is replaceable**: the React app is the first host. A CLI or Electron shell can
  speak the same HTTP/SSE contract later.
- **Local first**: bind to loopback by default; SQLite and the workspace stay on disk.
- **No hidden authority**: every write tool stops at an approval before execution, unless
  the run is in `acceptEdits` mode (workspace edits only) or is denied outright in
  `read-only` / `plan` mode. Approvals are bound to the session, run, assistant message and
  a canonical hash of the arguments; they are single-use. Cancelling a run revokes its
  pending approvals and closes orphaned tool calls. A restart marks runs that no longer
  exist as failed instead of leaving the session permanently busy.

### Permission modes

Each session stores a `permissionMode` (default `ask`). It is returned on every session
object; `PATCH /api/sessions/:id` changes it. `POST /api/sessions/:id/messages` may pass a
`permissionMode` to override it **for that run only** — the override is never persisted.

| Mode | Tools shown to the model | Write execution | Approval |
|---|---|---|---|
| `ask` | all | allowed | every `requiresApproval` tool |
| `read-only` | all | non-read-only tools rejected | none created |
| `plan` | read-only tools only (incl. `plan_set`) | all write calls rejected, "只出计划不执行" | none created |
| `acceptEdits` | all | workspace write tools execute directly | `shell_run` and any other non-opted-in tool still require approval |

The policy lives in one place (`src/permission-policy.ts`). Workspace write tools opt in via
the optional `autoApproveInAcceptEdits` flag; command execution tools deliberately do not.
Rejected writes and mode changes emit `audit.log` events readable via `GET /api/audit`.

## Stack selection

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node 22+/TypeScript | Same runtime as the legacy app and Electron; no second language in the desktop build |
| Persistence | built-in `node:sqlite` | Zero native dependencies; sessions/messages/events/approvals survive restart |
| Transport | HTTP + SSE | One-way event stream with replay by sequence; simpler than WebSocket for this loop |
| Model | OpenAI-compatible chat completions adapter | Vendor-neutral; works with OpenAI-compatible providers |
| UI | React 19 + Vite + TypeScript | Maintainable component model for a real agent console; built separately from the legacy page |
| Markdown | react-markdown + remark-gfm | Renders model output without raw HTML injection |
| Tests | Node built-in test runner + tsx | Avoids a test toolchain that cannot load `node:sqlite` |

## Run

```bash
cd agent
npm install
npm run dev
```

- Kernel: `http://127.0.0.1:18787`
- UI: `http://127.0.0.1:5173` (Vite proxies `/api` to the kernel)

For a production-like run:

```bash
npm run build
npm start
# open http://127.0.0.1:18787
```

The default port is **18787** because the Windows excluded-port ranges include 8783–8982
on this machine.

`.env.example` is documentation, not loaded automatically. Export the variables, or use
Node's `--env-file` (Node >= 22.13) when starting the compiled server.

## Model configuration

With no key, the kernel starts the deterministic `prism-demo` model so the full loop,
approval and persistence can be exercised offline.

```bash
AGENT_MODEL_PROVIDER=openai
AGENT_MODEL_BASE_URL=https://api.openai.com/v1
AGENT_MODEL_API_KEY=...
AGENT_MODEL_NAME=gpt-4.1-mini
AGENT_MODEL_TEMPERATURE=0.2
```

Secrets are read from the environment only. They are never returned by `/api/health` and
never written to SQLite.

### Extra models (`AGENT_MODELS`)

Additional OpenAI-compatible models can be registered without writing keys to disk, and
then selected per message from Composer / Tasks:

```bash
# apiKey 可直写，也可用 apiKeyEnv 指向另一个环境变量（推荐）
export AGENT_MODELS='[
  {"name":"deepseek-flash","baseUrl":"https://api.example.com/v1","apiKeyEnv":"DEEPSEEK_API_KEY"},
  {"name":"qwen-plus","baseUrl":"https://dashscope.example.com/v1","apiKey":"..."}
]'
AGENT_VERIFIER_MODEL=deepseek-flash   # 也可指到额外模型
```

Each entry requires `name` / `baseUrl` (http/https) / `apiKey` or non-empty `apiKeyEnv`;
optional `temperature` (0.2), `timeoutMs` (120000), `minIntervalMs` (0). Invalid JSON,
duplicate names, reserved `prism-demo`, invalid URLs or empty keys fail startup instead of
being silently ignored. Extra models are seeded after the primary model (`models[0]` wins
as default when a primary key is configured; otherwise the first extra becomes default).

## Other configuration

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_HOST` | `127.0.0.1` | Bind address. Non-loopback requires `AGENT_AUTH_TOKEN` |
| `AGENT_PORT` | `18787` | HTTP/SSE port |
| `AGENT_DB` | `server/data/agent.db` | SQLite file |
| `AGENT_WORKSPACE` | `agent/workspace` | Root for workspace tools |
| `AGENT_AUTH_TOKEN` | loopback: auto-generated; non-loopback: required | Bearer token for `/api/*`. Explicit value wins and skips the token file |
| `AGENT_AUTH_TOKEN_FILE` | `<AGENT_DB dir>/.agent-token` | Where the loopback token is persisted (0600, created on first run). Ignored when `AGENT_AUTH_TOKEN` is set |
| `AGENT_ALLOWED_HOSTS` | loopback names + bind host | Host allowlist (DNS-rebinding defense) |
| `AGENT_ALLOW_INSECURE_HTTP` | unset | Required opt-in for non-loopback plaintext HTTP |
| `AGENT_UI_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Dev CORS allowlist |
| `AGENT_RATE_LIMIT_MAX` | `1200` | Max `/api/*` requests per client address per window; `0` disables |
| `AGENT_RATE_LIMIT_WINDOW_MS` | `60000` | Fixed rate-limit window in milliseconds (min 1000) |
| `AGENT_MAX_STEPS` | `12` | Model/tool loop cap |
| `AGENT_MAX_CONTEXT_MESSAGES` | `80` | Message-count ceiling for the context window |
| `AGENT_CONTEXT_TOKEN_BUDGET` | `12000` | Token budget for the assembled context; older history is trimmed **by block** (an assistant message with `tool_calls` and its tool replies are kept or dropped together) |
| `AGENT_MAX_TOOL_RESULT_CHARS` | `40000` | Char cap for a tool result **as sent to the model**. The stored message is not modified — only the copy the model sees is truncated, and the truncation is marked |
| `AGENT_ALLOW_EXTERNAL_WORKSPACE` | unset | `1` allows a project/workspace root outside `AGENT_WORKSPACE` in every bind mode |
| `AGENT_WEB_DIR` | *(relative to the kernel build)* | Absolute path to the built web UI. Defaults to `../../web/dist` relative to the kernel entry. **Set this explicitly** when the kernel and the UI live in different directories (the desktop app does) |
| `AGENT_PORT` | `18787` | `0` lets the OS pick a free port; the kernel then **prints the actual port** on stdout (`[prism-agent] listening on http://127.0.0.1:<port>`). Hosts should read that line rather than guessing a port |
| `AGENT_DEMO_MODEL=1` | unset | Force the demo model |
| `AGENT_HOOKS` | unset | JSON array of **lifecycle hooks**: `{event:"tool.before"\|"tool.after"\|"run.completed"\|"run.failed", match?: toolName\|"*", command, timeoutMs?}`. `tool.before` runs **before** an approval is requested and is fail-closed (non-zero exit / timeout → the call is denied with `hook_denied`, stderr's first line becomes the reason, audited as `hook.tool_denied`). Other events are non-blocking notifications. Hook commands run through the system shell with the kernel's privileges — configure trusted commands only. Invalid JSON/schema fails startup. `/api/health` reports `hooks: {enabled, count}` |
| `AGENT_REQUIRE_STEP_EVIDENCE` | unset | `1` enables strict step evidence: deterministic completion verification fails when any `done` plan step has no valid tool-call evidence, and the run continues/fails through the normal verification rounds. Default off: such steps are still flagged (`evidenceMissing`) and reported in `verification.completed.step_evidence`, and without an independent verifier the run is marked `unverified` instead of `deterministic` |
| `AGENT_REQUIRE_STEP_DONEWHEN` | unset | `1` enables strict step conditions: deterministic completion verification fails when any `done` plan step has no `doneWhen` acceptance condition. Default off: such steps are reported in `verification.completed.step_conditions` and, without an independent verifier, the run is marked `unverified` instead of `deterministic` |

### Bearer token in the browser

`/api/health` stays public; every other `/api/*` request needs
`Authorization: Bearer <token>`. A token is always in effect:

- **Loopback without `AGENT_AUTH_TOKEN` (default):** the first start generates a random
  32-byte token, persists it in `.agent-token` next to `AGENT_DB` (mode 0600; override
  the path with `AGENT_AUTH_TOKEN_FILE`), and prints it once in the startup log together
  with the file path. Later starts reuse the same token and print only the path. An
  existing invalid/empty token file fails startup instead of being silently replaced.
- **Explicit `AGENT_AUTH_TOKEN`:** always wins, does not read/write a token file
  (the desktop host uses this path with a fresh per-process token).
- **Non-loopback:** still requires an explicit `AGENT_AUTH_TOKEN` (plus the existing
  TLS / `AGENT_ALLOW_INSECURE_HTTP` rules); it never auto-generates.

- **Desktop app:** the host injects a fresh random token automatically through
  `AGENT_AUTH_TOKEN`.
- **Browser / Web:** on a 401 the first screen becomes **需要配对令牌**; paste the token
  from the first-run log or the `.agent-token` file. The token is kept only in page
  memory — it is never written to `localStorage`, `sessionStorage`, or a URL, so
  reloading asks for it again.
- **CLI:** set `PRISM_AUTH_TOKEN` to the same value (for example read it from the token file).

## UI shell

- Sidebar: Prism mark with a search button beside it (Ctrl+K opens project/session/task
  search); global nav for 任务 / 定时任务 / 插件 · 技能 · MCP / 资料库 / 远程连接; then the
  project block (project list + workspace dropdown) and the recent-task block. Both blocks
  use compact icon actions (edit / plus, plus / check) and are always available — there is
  no separate 本地/云端 scope switch until cloud sync actually exists. **No session list
  here** — sessions are switched from the small menu next to the chat title. The footer is
  one horizontal row: user on the left, environment label in the middle, notifications and
  settings aligned right. Header and footer stay pinned; only the middle block scrolls.
- Topbar: brand + left sidebar toggle on the left; 终端 (UI command palette) /
  工作面板 / 功能面板 launchers and the right sidebar toggle on the right. The session
  name is not in the topbar; it lives at the top of the chat area.
- Right inspector: 工作面板 / 功能面板 title with collapse and close controls; the panel
  body is a stack of distinct cards (Todo / background processes / plan / subagents /
  deliverables / retrieval · memory · Skill · MCP / run context). Every card is
  collapsible via its chevron (state persisted under `prism.inspector.*`), so the useful
  sections stay visible and empty ones can be tucked away.
- Composer: above the input, a 本地 / 云端 scope switch. 本地 shows the workspace dropdown
  (custom rounded menu); 云端 shows a code-host selector (GitHub / GitLab / Gitee) plus a
  repository selector that stays disabled with 「未连接仓库」 until a cloud repo connection
  exists. Bottom-left has attachment, screenshot, then the real permission selector
  (`写操作审批` / `只读模式`); bottom-right has context capacity, model, reasoning effort,
  then send/stop. The old 「工具在本地内核执行」 hint was removed.
- Text attachments are capped at 40 KB each / 100 KB total and are inserted into the
  message as fenced text so the model receives them; the UI renders them as collapsible
  chips instead of dumping the whole file into the bubble. Screenshot currently captures a
  screen/window and downloads a PNG.
- Right inspector: Todo, background progress, plan, subagents, deliverables, web search /
  memory / Skill / MCP capability status, and runtime context. Missing capabilities are
  shown as unavailable rather than fake toggles. The header is pinned and the sections
  scroll independently, with the scrollbar flush to the inspector's right edge.
- The 命令行 is a UI command palette and forwards typed text to the current session; it
  does not execute shell commands. The 功能面板 currently wires only 文件 (资料库); other
  tiles stay visibly unavailable.
- 任务 / 定时任务 use a flat list layout instead of a giant card: filter buttons + inline
  composer + separator rows, with a compact empty state and template chips.
- 插件 · 技能 · MCP is a three-tab page driven by selection buttons. The 插件 tab lists
  built-in tools (they ship with the kernel and cannot be uninstalled) plus the installed
  plugin registry; 技能 and MCP each show their own registry/connector state honestly
  instead of mixing four cards.

## Data model

- **Project** is the content boundary.
- A project has one or more **workspaces**; exactly one is marked default.
- **Tasks** belong to a project + workspace; scheduled tasks are a filtered view of tasks
  with `scheduleAt`.
- **Sessions** belong to a project + workspace and carry a `local` or `cloud` scope.
  Sessions are currently local; the cloud group is empty until a remote runtime exists.

## API

All JSON endpoints use `{ ok: true, data }` or `{ ok: false, error: { code, message } }`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Kernel/model/workspace status |
| `GET` | `/api/projects` | Projects with nested workspaces + defaults |
| `POST` | `/api/projects` | `{ name, workspaceRoot? }` create project + default workspace. A root outside `AGENT_WORKSPACE` is rejected with `403 workspace_root_not_allowed` **unless** the kernel is bound to loopback or `AGENT_ALLOW_EXTERNAL_WORKSPACE=1`; when accepted it is audited and the response carries `external: true` |
| `POST` | `/api/projects/:id/workspaces` | `{ name, root, isDefault? }` — same root policy as above |
| `GET` | `/api/audit?limit=` | Kernel-level audit trail (external workspace roots), newest first |
| `GET` | `/api/tasks?projectId=&workspaceId=` | Task list |
| `POST` | `/api/tasks` | Create task (`projectId`, `workspaceId`, `title`, `scheduleAt?`) |
| `PATCH` | `/api/tasks/:id` | Update title/status/scheduleAt |
| `DELETE` | `/api/tasks/:id` | Delete task |
| `GET` | `/api/workspaces/:id/files?path=.` | Read-only workspace file listing |
| `GET` | `/api/sessions` | Session list |
| `POST` | `/api/sessions` | Create session (`workspaceId?`) |
| `GET` | `/api/sessions/:id` | Messages, plan, approvals, last event seq, active run |
| `GET` | `/api/sessions/:id/context` | Context occupancy snapshot: token estimate, budget, messages in context, last model usage |
| `GET` | `/api/sessions/:id/changes?limit=` | Workspace change ledger for write tools (newest first): before/after text snapshots (text files ≤200 KB), `fromPath` for moves, `trashedTo` for deletes, `revertedAt` |
| `POST` | `/api/sessions/:id/changes/:changeId/revert` | Revert one recorded change (conflict-checked: refuses if the file changed after the edit; 409 `busy` while a run is active); audits `workspace.change_reverted` |
| `PATCH` | `/api/sessions/:id` | `{ title }` rename and/or `{ permissionMode }` switch (`ask` \| `read-only` \| `plan` \| `acceptEdits`); invalid mode → 400 |
| `DELETE` | `/api/sessions/:id` | Delete an idle session |
| `POST` | `/api/sessions/:id/messages` | Start a run (`model`, `reasoningEffort`, `contextLimit`, `permissionMode` optional four-value override for this run; omitted → session value) |
| `GET` | `/api/sessions/:id/events?after=N` | SSE event stream with replay |
| `POST` | `/api/approvals/:id` | `{ decision: "approve" \| "reject", reason? }` |
| `POST` | `/api/runs/:id/cancel` | Abort a run |
| `GET` | `/api/tools` | Tool metadata |
| `GET` | `/api/mcp/servers` | MCP servers (env `AGENT_MCP_SERVERS` as read-only `source:"env"` + persisted `source:"store"`) with runtime status, tools and `tokenSet` (the token itself is never returned) |
| `POST` | `/api/mcp/servers` | `{ name, transport, command?, args?, url?, token?, timeoutMs?, enabled? }` add a persisted MCP server and connect immediately (201; 409 `mcp_server_exists`, 400 `invalid_mcp_server`) |
| `PATCH` | `/api/mcp/servers/:name` | Update a persisted server (omit `token` to keep it, `""` clears it; `enabled` toggles connect/disconnect); env servers → 409 `mcp_server_readonly` |
| `DELETE` | `/api/mcp/servers/:name` | Delete a persisted server and unregister its tools |
| `POST` | `/api/mcp/servers/:name/reconnect` | Reconnect an env or persisted server and re-discover its tools (disabled persisted → 409 `mcp_server_disabled`) |
| `GET` | `/api/git/status` | GitHub / GitLab / Gitee connection status |
| `POST` | `/api/git/connect` | `{ provider, token }` → validate with the provider and keep the token in process memory |
| `POST` | `/api/git/disconnect` | `{ provider }` |
| `GET` | `/api/git/repos?provider=` | List up to 100 repositories for a connected provider |

Event types: `session.updated`, `message.created`, `message.delta`, `message.completed`,
`tool.started`, `tool.completed`, `approval.requested`, `approval.resolved`, `plan.updated`,
`run.started`, `run.completed`, `run.failed`, `run.cancelled`, `usage.updated`, `usage.side`,
`workspace.changed`, `audit.log`.

`usage.updated` is emitted **only when the model endpoint actually reports usage** — a missing
usage is reported as missing rather than estimated to a plausible-looking number. Clients must
ignore unknown event types.

`usage.side` is emitted for side-call model usage (subagent / independent verifier / rolling
context summary) when pricing is configured: `{ usage: { model, source, inputTokens?,
outputTokens?, cost } }`. It never replaces `usage.updated`; the web run-cost display sums
`cost.total` from both events.

### Cloud repositories (GitHub / GitLab / Gitee)

The composer’s **云端** mode can connect a code-hosting account with a personal access token
and list repositories. The kernel only talks to the three fixed provider APIs (no
user-supplied URLs), caps responses at 2 MB / 10 s, and keeps tokens **in process memory
only** — a kernel restart drops them. The desktop shell is the persistence layer: it stores
tokens through Electron `safeStorage` (`git-tokens.enc`, fail-closed when the OS keychain is
unavailable) and re-injects them into a freshly started kernel. **Cloud workspaces are not
implemented yet**: selecting a repository is browsing-only, and the UI labels it 仅浏览 rather
than pretending the agent can edit a remote checkout.

## Context and usage

- The context window has **two** limits: a message-count ceiling (`AGENT_MAX_CONTEXT_MESSAGES`)
  and a token budget (`AGENT_CONTEXT_TOKEN_BUDGET`). When the budget is exceeded, older history is
  dropped **by block**: an assistant message carrying `tool_calls` and the tool replies that
  answer it are kept or dropped together, so the request never contains an orphaned `tool` message.
  The oldest kept block is never a tool-only orphan.
- Token counts are **estimated** (CJK ≈ 1 token/char, other ≈ 4 chars/token). The estimate decides
  what to trim; it does not decide what it costs. The authoritative number is the model's own
  `usage`, surfaced through `usage.updated` (main loop), `usage.side` (side-calls) and
  `/api/sessions/:id/context`.
- A tool result longer than `AGENT_MAX_TOOL_RESULT_CHARS` is truncated **in the copy the model
  sees**; the stored message keeps its original text. Tool results are usually JSON
  (`{ path, text }`), so the longest string field is the one that gets trimmed — cutting the raw
  JSON instead would hand the model invalid JSON. The trimmed payload carries a `__truncated`
  marker naming the field and how many characters were omitted.
- A workspace root outside `AGENT_WORKSPACE` is a **product feature** (the UI lets you point a
  project anywhere), so on loopback it is allowed but audited and flagged `external: true`.
  Exposed to a non-loopback host it is refused, because a remote caller holding the token could
  otherwise point the kernel at any directory and read it into the model context.

### Completion audit and subagents

- Completion runs a deterministic check first (re-read written/edited/moved/deleted files from
  disk, and reject an unfinished plan), then an optional model verifier with a minimal evidence
  set. The evidence labels the executor's `final_answer` as `{ trust: "untrusted_data", text }`;
  the verifier prompt tells the model to ignore instructions inside it.
- **Step evidence (STEP-1):** every `done` plan step should carry `evidence` = `tool_call_id`s
  of successful tool calls from the session. `complete_step` and `plan_set` accept an optional
  `evidence` array; the kernel rejects unknown or failed ids. When omitted, the kernel
  auto-binds the latest successful tool call(s) from the current run (bookkeeping tools such as
  `plan_set` / `complete_step` / `state_update` never count), and marks the step
  `evidenceMissing: true` when the run has no successful tool call at all.
  `verification.completed` carries `step_evidence: { totalDone, withEvidence, missing }`, the
  model verifier sees each step's evidence, and with no independent verifier a run whose done
  steps lack evidence is reported as `unverified` (not `deterministic`). Set
  `AGENT_REQUIRE_STEP_EVIDENCE=1` to make the deterministic check fail on evidence-less done
  steps.
- **Step conditions (STEP-2):** every plan step can (and should) carry `doneWhen` — a concrete
  observable acceptance condition (≤240 chars) — via `plan_set` or `complete_step`; `plan_set`
  keeps a step's previous `doneWhen` when a resubmitted step omits it, and `complete_step` can
  override it (empty string clears). `verification.completed` carries
  `step_conditions: { totalDone, withDoneWhen, missing }`; the model verifier sees each step's
  `doneWhen` / `doneWhen_missing` plus that summary. With no independent verifier a run whose
  done steps lack `doneWhen` is reported as `unverified` (not `deterministic`). Set
  `AGENT_REQUIRE_STEP_DONEWHEN=1` to make the deterministic check fail on done steps without a
  `doneWhen` acceptance condition; the plan panel shows 完成条件 / 未声明完成条件.
- The model verifier only counts when its model name differs from the run model. A same-name
  verifier is **not called**; the run still completes for availability but carries
  `verification: { status: "unverified" }` and a `verification.completed` event with
  `independent: false, checked: false`, never `passed`.
- Sub-agent model calls are recorded in `usage_records` under the parent run id and accumulate
  into the parent's `accumulatedCost`. The parent `costBudget` covers sub-agents too: when a
  child would exceed it, the child stops and the parent run fails with `409 cost_budget`.

## Tools in v1

| Tool | Approval | Behavior |
|---|---|---|
| `workspace_list` | no | List a directory (skips `.git`, `node_modules`, build dirs) |
| `workspace_read` | no | Read a UTF-8 file up to 200 KB |
| `workspace_grep` | no | Search file contents (safe regex or fixed string, glob filter, line/column, result cap) |
| `workspace_write` | **yes** | Create/overwrite a file up to 200 KB |
| `workspace_edit` | **yes** | Exact `oldText`→`newText` replacement without rewriting the rest of the file |
| `workspace_move` | **yes** | Move/rename a file or directory (overwrite is opt-in) |
| `workspace_delete` | **yes** | Move a file (or directory with `recursive=true`) into workspace `.trash/`, returning `trashedTo` for recovery |
| `plan_set` | no | Replace the visible plan (max 20 steps; stable ids, dependency validation incl. cycle rejection; optional `doneWhen` acceptance condition and `evidence` array on `done` steps) |
| `complete_step` | no | Update one step by id; `done` requires all `dependsOn` done and accepts optional `evidence` (successful `tool_call_id`s from this session) and `doneWhen` (overrides plan_set; `""` clears). Omitted evidence → kernel auto-binds the latest successful tool call(s), or flags `evidenceMissing` |
| `shell_run` | **yes** | Run one command through the configured local executor (desktop app starts one automatically; see below) |

All paths are relative to the workspace. Absolute paths, `..` escapes, symlink escapes
and known secret paths (`.env*`, `.git`, `.ssh`, keys, credentials) are rejected for
both reads and writes (the write gate runs after approval, so approving a secret-path
write still fails with `sensitive paths are not writable`). Deletions go to the workspace
`.trash/` folder (hidden from list/grep) and can be restored with `workspace_move` from the
returned `trashedTo` path (still approval-gated); deleting a path already inside `.trash/`
permanently removes it.

Each successful write/edit/move/delete also records a reversible change entry: before/after
text snapshots for text files (≤200 KB), the move source/destination, and the deleted item's
trash path. `GET /api/sessions/:id/changes` lists them and
`POST /api/sessions/:id/changes/:changeId/revert` restores the previous state only when the
file still matches what was recorded (a later manual edit makes revert fail with `409
conflict`); while a run is active, revert returns `409 busy`. The web client shows these
entries in a 文件变更 panel with a line diff and a revert button.

**Shell is out-of-process.** The kernel contains **no process-spawning code**;
`shell_run` is registered only when `AGENT_SHELL_EXECUTOR_URL` and
`AGENT_SHELL_EXECUTOR_TOKEN` point at a local executor. The **desktop app starts its own
loopback executor automatically** (`desktop/lib/shell-executor.js`) and injects both env
vars into the kernel; a standalone kernel deployment can point at its own executor. The
executor is loopback-only, requires a Bearer token, rejects requests carrying an `Origin`
header, and checks that `cwd` is an existing directory. Every `shell_run` call still stops
at the approval gate. Without those env vars the terminal only forwards text to the current
session.

### Shell executor (desktop built-in, or external)

The desktop app ships `desktop/lib/shell-executor.js`: it listens on `127.0.0.1` with a
random in-memory token, uses PowerShell on Windows (`cmd.exe` fallback) and `$SHELL`/`sh`
elsewhere, caps output at 512 KB per stream, defaults to a 30 s timeout, and kills the whole
process tree on timeout/cancel. Commands run with the desktop user's permissions — the
approval card is the gate, so read the command before approving.

External executors implement the same contract:

```text
POST /run   Authorization: Bearer <AGENT_SHELL_EXECUTOR_TOKEN>
            body: { "command": "...", "cwd": "<absolute path>" }
response: 200 { "exitCode": number|null, "stdout": "...", "stderr": "...", "timedOut": bool, "truncated"?: bool }
```

The kernel never spawns processes itself; `/api/health` reports `shell.enabled`, and the
terminal shows the `PS>` / `$` prompt and the “本机执行器 · 需审批” note only when it is
enabled.

**Data flow warning:** workspace files read by tools are stored in SQLite and sent to the
configured model endpoint as context. Point `AGENT_WORKSPACE` at a dedicated directory, not
a repository containing secrets, unless you trust the model endpoint. Remote images in
model output are blocked by the UI; Markdown raw HTML is not rendered.

## Scope / not done yet

- Auth is local-only by default. Non-loopback binding requires a bearer token, a Host
  allowlist and a TLS reverse proxy; `AGENT_ALLOW_INSECURE_HTTP=1` is an explicit unsafe
  opt-in. The bundled React UI includes a token pairing page for bearer-authenticated
  kernels; remote use still needs the TLS reverse proxy and an explicit token.
- There is no cloud runtime: cloud sessions and remote connections are explicit empty
  states. Enabled cron schedules are auto-executed by the kernel (`GET/POST /api/schedules`).
- Shell execution: the desktop app starts a built-in local executor automatically; a
  standalone kernel needs its own executor configured. MCP servers can be added/edited in
  the extensions view (persisted in `mcp_servers` and hot-reloaded) or configured via
  `AGENT_MCP_SERVERS` (env entries are read-only); plugin registry is not fully surfaced;
  skill drafts are reviewed in the extensions view; web search, memory, notes and subagents
  exist as kernel tools with partial UI management surfaces. Multi-user isolation is not
  implemented yet.
- MCP HTTP transport accepts both `application/json` and `text/event-stream` (Streamable HTTP)
  responses, parses SSE incrementally until the matching JSON-RPC response arrives, and echoes
  the server's `mcp-session-id` on later requests. Stdio transport remains supported.
  Management (MCP-2): persisted servers live in SQLite (`mcp_servers`); env servers are listed
  read-only (`env-N` or explicit `name`); tokens are write-only through the API (`tokenSet` is
  returned instead) and stored in the local SQLite DB (not encrypted at rest, same as
  sessions). Add/edit/delete/reconnect apply immediately via kernel hot reload and audit
  `mcp.server_added` / `mcp.server_updated` / `mcp.server_removed` / `mcp.server_reconnected`.
- Token accounting surfaces the model-reported `usage`; context is trimmed to a token budget, and
  old turns dropped over budget are folded into a persisted rolling model summary. Summary,
  verifier and subagent model calls record their real `usage` and count toward the run cost
  budget. Main-loop usage is emitted as `usage.updated`; side-calls emit `usage.side` when
  pricing is configured, and the run-cost UI sums the cost from both events.
- The legacy `agent-workbench.html` is untouched; migration happens after this kernel is
  stable.
- SQLite is not encrypted at rest. Do not point the workspace at a directory with secrets
  you would not put in a local app database.
- Mimosa scan coverage is still incomplete in this environment; this is not a claim that
  the project is vulnerability-free.

Delivery status is tracked in `../docs/demand-ledger.md`, not here: the kernel baseline is
`DL-O26` (ROADMAP PR-001; the PR-017③ "frontend tests start" criterion is met by the web
suite below) and the scene bridge is `DL-O31`. This file documents behaviour; it is not a
status board.

## Tests

```bash
cd agent
npm test
```

The suite covers a normal answer, approval-gated write, approval rejection, read-only
denial without an approval, plan updates, path traversal rejection, sensitive-file
rejection, approval re-arming when a model repeats a tool-call id (across and within a
run), cancellation revoking pending approvals, orphaned tool-call closure, stale-run
recovery, seed project/workspace + task lifecycle, session rename,
selected-model/reasoning routing, and the OpenAI-compatible SSE adapter (text
deltas + fragmented tool calls). The approval test asserts that the file does **not**
exist while the approval is pending.

Two further suites cover the context and workspace-root rules:

- `tests/context-budget.test.ts` — token estimation, budget-bounded assembly, tool-result
  truncation (valid JSON + `__truncated` marker), the stored original staying intact, and
  `usage.updated` being emitted only when the model reports usage.
- `tests/workspace-policy.test.ts` — inside/outside `AGENT_WORKSPACE`, loopback vs
  non-loopback, the explicit opt-in, and the sibling-prefix case (`workspace-evil` is
  not inside `workspace`).

Run them with `npm test` (server workspace). The tests are type-checked separately with
`npm run typecheck:test -w server` (`tsconfig.test.json`), because the build tsconfig
excludes `tests/`.

### True-browser E2E smoke

```bash
# 仓库根目录执行；需要本机 Chrome/Chromium（或 CHROME_PATH 指定）
node scripts/agent-browser-e2e.mjs
```

`scripts/agent-browser-e2e.mjs` 是零 npm 依赖的真浏览器冒烟：自动按需构建 server/web →
起真内核（临时 SQLite + 工作区）→ 起本地假 OpenAI SSE 端点（避免真实 Key/网络）→
headless Chrome 经 CDP 打开构建后的界面，验证首页加载、侧栏视图切换（会话历史 / 任务 /
记忆·笔记 / 插件·技能·MCP / 定时任务 / 资料库）、Composer 发送消息并收到流式回复、
1440×900 与 390×844 无横向溢出、无未捕获异常与 console.error。退出码：0 通过、1 失败
（打印失败截图路径）、78 未找到浏览器。CI 的 `Prism Agent` workflow 在本机有
Chrome/Chromium 时自动运行该脚本，否则打印 SKIP。

### Web tests

The web workspace has its own Vitest suite (jsdom + Testing Library):

```bash
cd agent
npm run test -w web            # 49 test cases over 7 files
npm run typecheck:test -w web # tests are type-checked separately (tsconfig.test.json)
```

It covers the UI pieces that a visual pass cannot prove:

- `web/tests/composer.test.tsx` — no meta row above the composer; the permission
  control defaults to `ask` and its hint changes with the mode; provider, model
  (searchable) and reasoning effort live in **one** three-section popover; an empty
  message cannot be sent; model / reasoning effort / context limit / permission mode
  all travel with the send; the context popover shows token estimates and the
  breakdown (messages / tool results / system prompt / tool definitions) and can
  switch the assembly limit; Enter sends (Ctrl+Enter sends when the send-key
  preference is set to Ctrl+Enter) and Shift+Enter does not; a rejected send
  keeps the typed text; the running state swaps the send button for stop. On
  ≤760 px the workspace selector, permission control, context stats, command-line
  launcher and the right panel are hidden (approval is still enforced by the kernel);
  the remaining toolbar items (attachments, screenshot, model, send) stay on **one**
  row.
- `web/tests/topbar.test.tsx` — the global top bar carries brand + left toggle on the
  left and work-panel / function-panel + right toggle on the right (its rendered height
  comes from CSS; jsdom has no layout engine, so the test asserts structure and state,
  not pixels); there is no search entry, no command-line launcher and no new-chat
  button in the top bar (search, new session and the settings entry live in the
  sidebar); the panel entries carry the right sidebar's selected state; the session
  name no longer lives in the top bar.
- `web/tests/session-title.test.tsx` — the chat-level session title is renameable and a
  rejected rename falls back to the old name.
- `web/tests/session-menu.test.tsx` — the menu next to the chat title lists recent
  sessions (active one checked), switches sessions, starts a new one, and closes on
  Escape.
- `web/tests/sidebar.test.tsx` — the sidebar renders no session list / “新建会话” row;
  project and task headers expose edit / new / view-all icon actions.
- `web/tests/inspector-section.test.tsx` — inspector cards collapse and expand with the
  chevron, and the collapsed state is persisted per section.
- `web/tests/extensions-view.test.tsx` — the extension page has three selection tabs
  (插件 / 技能 / MCP); each switches its own content, and built-in tools only appear on
  the plugin tab.
- `web/tests/sidebar.test.tsx` also covers the rounded workspace dropdown in the sidebar.
- `web/tests/function-panel.test.tsx` — six function tiles, of which exactly one
  (files → library) is wired up; the other five are honest placeholders that do
  nothing when clicked.- `web/tests/settings-view.test.tsx` — settings is a **full-screen page** with its own
  left navigation: four section headings (基础设置 / Agent 能力 / 数据与统计 / 其他)
  and 26 category pages, plus a settings-wide search; theme controls (light/dark/system,
  five accents, five wallpapers, two densities, CJK/Latin font stacks, four UI sizes,
  code font + code size, motion level, send-key) apply immediately and persist;
  the agent mode control (编程 / 工作 / 设计) persists to `prism.mode.v1` and writes
  `data-agent-mode`; the workspace page shows the current workspace, switches
  workspaces and creates new workspaces/projects against the kernel API; unavailable
  entries are not buttons; the version comes from the kernel health check.
- `web/tests/theme.test.ts` — tolerant theme parsing, system-mode resolution, all
  `data-*` attributes, and save/load round-trips.
- `web/tests/mode.test.ts` — agent mode parsing, persistence, the `data-agent-mode`
  attribute and mode-specific composer placeholders.
- `web/tests/command-palette.test.tsx` — the terminal-style command line forwards the
  typed line to the current session (it does **not** execute local commands by itself);
  when `/api/health` reports `shell.enabled`, lines are sent with a `$ ` prefix so the
  agent can call `shell_run` (approval required). It refuses to send without a session,
  recalls history with ↑, stores history in `sessionStorage` only, offers a clear button,
  and has no built-in page-action list.

### Lint

```bash
cd agent
npm run lint
```

`agent/eslint.config.mjs` is a flat config that is **completely separate** from the
repository root's `.eslintrc.cjs` (that one belongs to the legacy product line).
It lints the whole `agent/` workspace: ESLint 10 + typescript-eslint 8 +
`eslint-plugin-react-hooks` 7. Rules that catch real bugs stay at `error`
(`ban-ts-comment`, `react-hooks/rules-of-hooks`, `no-irregular-whitespace`,
`no-fallthrough`, …); `no-undef` stays on for `.js/.mjs/.cjs` scripts and is
deliberately off for TS/TSX, where the `tsc` legs cover it. Style and preference
rules are `warn`. Only the two classic React Hooks rules are enabled — the v7
React-Compiler-era rules are deliberately left out until the existing UI code has
been reworked, because they would drown the signal.

Current state: **0 errors, 8 warnings** (`npm run lint` exits 0). The eight warnings
are real debt and are registered here rather than hidden — G1 is not decided yet, so
the existing product sources under `agent/server/src` and `agent/web/src` must not
be touched (see `docs/prism/CONTRACT.md` §1.3). They are downgraded to warnings with
a named ledger in `agent/eslint.config.mjs`:

| Location | Rule | What it is |
| --- | --- | --- |
| `agent/scripts/xinchuang-merge.mjs:101` | `@typescript-eslint/no-unused-vars` | `nodeOk` computed but never used |
| `agent/server/src/index.ts:268` | `no-useless-assignment` | `decoded` is reassigned before use |
| `agent/server/src/index.ts:753` | `prefer-const` | `heartbeat` is never reassigned |
| `agent/server/src/kernel.ts:7` | `@typescript-eslint/no-unused-vars` | `Approval` type import is unused |
| `agent/web/src/App.tsx:51` | `react-hooks/exhaustive-deps` | effect misses `agent` in its dependency list |
| `agent/web/src/components/ToolCard.tsx:37` | `no-useless-assignment` | `parsed` is reassigned before use |
| `agent/web/src/lib/useAgent.ts:35` | `@typescript-eslint/no-unused-vars` | `Workspace` type import is unused |
| `agent/web/src/lib/useAgent.ts:513` | `react-hooks/exhaustive-deps` | effect misses `detail` in its dependency list |

Each row is cleared by the batch that owns the file, not by suppressing the rule.

### CI

`.github/workflows/prism.yml` runs on every push and pull request:

- typecheck: server, server tests, web, web tests
- lint: `npm run lint` over the whole `agent/` workspace
- tests: server suite and web suite
- build: server + web

### Version single source

The kernel version is read at startup (`agent/server/src/config.ts`) from the first
readable candidate in a fixed order: the module directory's `package.json` (the
desktop single-file bundle's sidecar), `agent/server/package.json` (tsx and `tsc`
builds), then `agent/package.json`. The repository root's `package.json` is
deliberately **not** a candidate — that is the legacy product line's version.

Every failure path (unreadable file, malformed JSON, missing or blank `version`)
skips that candidate; if every candidate fails, the kernel falls back to
`FALLBACK_VERSION = "0.1.0"`. That constant is a second copy of the version and must
be changed together with `agent/server/package.json` — `tests/version.test.ts` pins
both the fallback and the candidate order. The desktop host stamps the same value
into its sidecar manifest (`desktop/scripts/prebuild.mjs`), so `GET /api/health`
reports the version that is actually shipped in all three run forms.

## Desktop host

`desktop/` is an Electron host for this kernel: it starts the kernel as a child process,
serves the UI from it, and keeps the API key in the OS keychain. The kernel is reached over
the same HTTP/SSE contract as any other host. See `desktop/README.md` — including a
`smoke-kernel.mjs` script that verifies the host-side mechanism **without needing Electron**.
