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
- **No hidden authority**: every write tool stops at an approval before execution, or is
  denied outright when the run is started in `read-only` mode.
  Approvals are bound to the session, run, assistant message and a canonical hash of the
  arguments; they are single-use. Cancelling a run revokes its pending approvals and
  closes orphaned tool calls. A restart marks runs that no longer exist as failed instead
  of leaving the session permanently busy.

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

## Other configuration

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_HOST` | `127.0.0.1` | Bind address. Non-loopback requires `AGENT_AUTH_TOKEN` |
| `AGENT_PORT` | `18787` | HTTP/SSE port |
| `AGENT_DB` | `server/data/agent.db` | SQLite file |
| `AGENT_WORKSPACE` | `agent/workspace` | Root for workspace tools |
| `AGENT_AUTH_TOKEN` | unset | Bearer token for `/api/*` |
| `AGENT_ALLOWED_HOSTS` | loopback names + bind host | Host allowlist (DNS-rebinding defense) |
| `AGENT_ALLOW_INSECURE_HTTP` | unset | Required opt-in for non-loopback plaintext HTTP |
| `AGENT_UI_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Dev CORS allowlist |
| `AGENT_MAX_STEPS` | `12` | Model/tool loop cap |
| `AGENT_MAX_CONTEXT_MESSAGES` | `80` | Message-count ceiling for the context window |
| `AGENT_CONTEXT_TOKEN_BUDGET` | `12000` | Token budget for the assembled context; older history is trimmed **by block** (an assistant message with `tool_calls` and its tool replies are kept or dropped together) |
| `AGENT_MAX_TOOL_RESULT_CHARS` | `40000` | Char cap for a tool result **as sent to the model**. The stored message is not modified — only the copy the model sees is truncated, and the truncation is marked |
| `AGENT_ALLOW_EXTERNAL_WORKSPACE` | unset | `1` allows a project/workspace root outside `AGENT_WORKSPACE` in every bind mode |
| `AGENT_WEB_DIR` | *(relative to the kernel build)* | Absolute path to the built web UI. Defaults to `../../web/dist` relative to the kernel entry. **Set this explicitly** when the kernel and the UI live in different directories (the desktop app does) |
| `AGENT_PORT` | `18787` | `0` lets the OS pick a free port; the kernel then **prints the actual port** on stdout (`[prism-agent] listening on http://127.0.0.1:<port>`). Hosts should read that line rather than guessing a port |
| `AGENT_DEMO_MODEL=1` | unset | Force the demo model |

## UI shell

- Sidebar: Prism mark with a search button beside it (Ctrl+K opens project/session/task
  search); global nav for 任务 / 定时任务 / 扩展 / 资料库 / 远程连接; then the horizontal
  本地 / 云端 scope tabs at the top of the workspace area; each scope has its own project
  block and task block (cloud shows an honest unconnected state); the project block lists
  projects and the workspace selector (one default per project); then the active scope's
  session list. The footer is one horizontal row: user on the left, environment label in
  the middle, notifications and settings aligned right. Header and footer stay pinned;
  only the middle block scrolls vertically.
- Topbar: editable session name (PATCH persisted) on chat; section title on other views;
  run/stream status; and a single panel toggle for the right workbench.
- Right inspector header: 工作面板 title plus the three launchers in order: 命令行 (UI
  command palette), 工作面板 (return to panel top), 功能面板 (browser / light apps / files
  / canvas / terminal / subagents grid with honest unavailable states), then collapse and
  close controls.
- Composer: above the input, a status row shows the active approval policy and the `local`
  badge. Bottom-left has attachment, screenshot, then the real permission selector
  (`写操作审批` / `只读模式`); bottom-right has context capacity, model, reasoning effort,
  then send/stop.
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
| `PATCH` | `/api/sessions/:id` | `{ title }` rename |
| `DELETE` | `/api/sessions/:id` | Delete an idle session |
| `POST` | `/api/sessions/:id/messages` | Start a run (`model`, `reasoningEffort`, `contextLimit`, `permissionMode: "ask" \| "read-only"` optional) |
| `GET` | `/api/sessions/:id/events?after=N` | SSE event stream with replay |
| `POST` | `/api/approvals/:id` | `{ decision: "approve" \| "reject", reason? }` |
| `POST` | `/api/runs/:id/cancel` | Abort a run |
| `GET` | `/api/tools` | Tool metadata |

Event types: `session.updated`, `message.created`, `message.delta`, `message.completed`,
`tool.started`, `tool.completed`, `approval.requested`, `approval.resolved`, `plan.updated`,
`run.started`, `run.completed`, `run.failed`, `run.cancelled`, `usage.updated`, `audit.log`.

`usage.updated` is emitted **only when the model endpoint actually reports usage** — a missing
usage is reported as missing rather than estimated to a plausible-looking number. Clients must
ignore unknown event types.

## Context and usage

- The context window has **two** limits: a message-count ceiling (`AGENT_MAX_CONTEXT_MESSAGES`)
  and a token budget (`AGENT_CONTEXT_TOKEN_BUDGET`). When the budget is exceeded, older history is
  dropped **by block**: an assistant message carrying `tool_calls` and the tool replies that
  answer it are kept or dropped together, so the request never contains an orphaned `tool` message.
  The oldest kept block is never a tool-only orphan.
- Token counts are **estimated** (CJK ≈ 1 token/char, other ≈ 4 chars/token). The estimate decides
  what to trim; it does not decide what it costs. The authoritative number is the model's own
  `usage`, surfaced through `usage.updated` and `/api/sessions/:id/context`.
- A tool result longer than `AGENT_MAX_TOOL_RESULT_CHARS` is truncated **in the copy the model
  sees**; the stored message keeps its original text. Tool results are usually JSON
  (`{ path, text }`), so the longest string field is the one that gets trimmed — cutting the raw
  JSON instead would hand the model invalid JSON. The trimmed payload carries a `__truncated`
  marker naming the field and how many characters were omitted.
- A workspace root outside `AGENT_WORKSPACE` is a **product feature** (the UI lets you point a
  project anywhere), so on loopback it is allowed but audited and flagged `external: true`.
  Exposed to a non-loopback host it is refused, because a remote caller holding the token could
  otherwise point the kernel at any directory and read it into the model context.

## Tools in v1

| Tool | Approval | Behavior |
|---|---|---|
| `workspace_list` | no | List a directory (skips `.git`, `node_modules`, build dirs) |
| `workspace_read` | no | Read a UTF-8 file up to 200 KB |
| `workspace_write` | **yes** | Create/overwrite a file up to 200 KB |
| `plan_set` | no | Replace the visible plan (max 20 steps) |

All paths are relative to the workspace. Absolute paths, `..` escapes, symlink escapes
and known secret paths (`.env*`, `.git`, `.ssh`, keys, credentials) are rejected. Shell
execution is deliberately absent in v1.

**Data flow warning:** workspace files read by tools are stored in SQLite and sent to the
configured model endpoint as context. Point `AGENT_WORKSPACE` at a dedicated directory, not
a repository containing secrets, unless you trust the model endpoint. Remote images in
model output are blocked by the UI; Markdown raw HTML is not rendered.

## Scope / not done yet

- Auth is local-only by default. Non-loopback binding requires a bearer token, a Host
  allowlist and a TLS reverse proxy; `AGENT_ALLOW_INSECURE_HTTP=1` is an explicit unsafe
  opt-in. The bundled React UI does not yet have a token-entry flow, so remote use is
  API-only for now.
- There is no cloud runtime: cloud sessions and remote connections are explicit empty
  states. Scheduled tasks are registered but not auto-executed yet.
- No shell tool, MCP client, plugin/skill registry, web search, memory system, subagent
  orchestration, diff/undo or multi-user isolation yet. Those areas are visible in the UI
  as unavailable, not as working controls.
- Token accounting is **working but coarse**: the model-reported `usage` is surfaced, and the
  context is trimmed to a token budget; there is no compaction/summarisation yet, so a very long
  session loses old turns instead of summarising them.
- The legacy `agent-workbench.html` is untouched; migration happens after this kernel is
  stable.
- SQLite is not encrypted at rest. Do not point the workspace at a directory with secrets
  you would not put in a local app database.
- Mimosa scan coverage is still incomplete in this environment; this is not a claim that
  the project is vulnerability-free.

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

CI: `.github/workflows/prism.yml` runs `typecheck` (server / server tests / web), the
server test suite and a full build on every push and pull request. **Known gaps, stated
plainly**: `agent/` has no ESLint configuration yet, so the leg does not lint, and `web/`
still has no frontend tests.

## Desktop host

`desktop/` is an Electron host for this kernel: it starts the kernel as a child process,
serves the UI from it, and keeps the API key in the OS keychain. The kernel is reached over
the same HTTP/SSE contract as any other host. See `desktop/README.md` — including a
`smoke-kernel.mjs` script that verifies the host-side mechanism **without needing Electron**.
