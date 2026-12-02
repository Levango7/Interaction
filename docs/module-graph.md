# 分层源块依赖图（自动生成，勿手改）

> 由 `scripts/module-graph.mjs` 从 `src/*.js` 的**符号级引用**分析得出：
> 定义 = 块内顶格书写的 function/const/let/var/class；依赖 = 某块引用了恰好由另一块定义的符号。
> 块数 41（本文件由脚本生成；不含时间戳，避免每日无意义 diff）

## 1. 依赖矩阵（行依赖列）

| 块 \ 依赖 | 层 | 依赖的块 | 依赖符号数 |
|---|---|---|---|
| `core` | Core | — | 0 |
| `core-i18n` | Core | — | 0 |
| `core-shared` | Core | `core` | 1 |
| `core-commands` | Core | — | 0 |
| `util-markdown` | Util | — | 0 |
| `util-perf` | Util | — | 0 |
| `crypto` | Crypto | — | 0 |
| `data-idb` | Data | `crypto` | 1 |
| `data-links` | Data | `core` `core-shared` `crypto` | 8 |
| `data-migrate` | Data | `data-links` | 2 |
| `data-rw` | Data | `core` `core-i18n` `core-shared` `crypto` `data-links` | 9 |
| `chain` | Chain | `util-markdown` | 1 |
| `ai-tools` | AI | `ai-retry` `ai-subagent` `chain` `core` `core-i18n` `core-shared` `crypto` `data-idb` `data-links` `data-rw` `util-markdown` | 31 |
| `ai-loop` | AI | `ai-tools` `chain` `core` `crypto` | 9 |
| `ai-retry` | AI | `ai-loop` `ai-tools` `core-shared` `data-links` `data-migrate` `util-perf` | 50 |
| `ai-subagent` | AI | `ai-tools` `data-links` | 3 |
| `prism-scene-bridge` | Prism | `ai-tools` | 1 |
| `draw-canvas` | Draw | `render-widgets` `util-markdown` | 6 |
| `render-entry` | Render | `ai-retry` `ai-tools` `core-shared` `data-links` `data-rw` `render-overview` `render-scene-main` `render-scene-sub` `render-widgets` `util-markdown` `util-perf` | 66 |
| `render-scene-sub` | Render | `core-shared` `render-entry` `util-markdown` `util-perf` | 9 |
| `render-scene-main` | Render | `ai-retry` `ai-tools` `core-shared` `data-idb` `data-links` `data-rw` `render-entry` `render-overview` `render-scene-sub` `util-markdown` `util-perf` | 27 |
| `render-overview` | Render | `ai-retry` `ai-tools` `chain` `core-shared` `data-links` `data-rw` `render-entry` `render-scene-sub` `render-widgets` `util-markdown` | 51 |
| `render-widgets` | Render | `ai-retry` `ai-subagent` `ai-tools` `chain` `core` `core-shared` `crypto` `data-links` `data-migrate` `data-rw` `draw-canvas` `render-entry` `render-overview` `render-scene-main` `render-scene-sub` | 45 |
| `ui-theme` | UI | — | 0 |
| `ui-onboarding` | UI | `chain` `ui-daily` | 2 |
| `ui-guide` | UI | `crypto` `data-links` `render-entry` `render-scene-sub` `render-widgets` `util-perf` | 8 |
| `ui-scene-bind` | UI | `chain` `core-shared` `data-idb` `data-rw` `render-scene-main` `render-scene-sub` | 16 |
| `ui-palette` | UI | `ai-retry` `ai-tools` `core-commands` `core-shared` `data-links` `render-entry` `render-widgets` `ui-backup-stats` `ui-global-events` | 16 |
| `ui-daily` | UI | `chain` `core-shared` `data-rw` | 5 |
| `ui-backup-stats` | UI | `ai-retry` `ai-tools` `chain` `core-shared` `crypto` `data-idb` `data-links` `data-rw` `render-entry` `render-widgets` | 34 |
| `ui-drawer` | UI | `ai-retry` `crypto` `data-links` `data-migrate` `render-widgets` `ui-daily` `ui-ge-api` `ui-ge-theme` `ui-global-events` `ui-guide` `ui-theme` `util-markdown` | 47 |
| `ui-hotkeys` | UI | `ai-retry` `core-commands` `core-shared` `data-rw` `render-widgets` `ui-drawer` `ui-palette` `ui-scene-bind` | 10 |
| `ui-select` | UI | — | 0 |
| `ui-global-events` | UI | `ai-retry` `ai-tools` `core` `core-shared` `crypto` `data-idb` `data-links` `data-migrate` `data-rw` `render-entry` `render-scene-main` `render-widgets` `ui-backup-stats` `ui-daily` `ui-drawer` `ui-ge-api` `ui-ge-calendar` `ui-ge-integrations` `ui-ge-pomodoro` `ui-ge-theme` `ui-guide` `ui-onboarding` `ui-palette` `ui-theme` `util-perf` | 149 |
| `ui-ge-api` | UI | `core-i18n` `crypto` `render-overview` `ui-drawer` | 5 |
| `ui-ge-plugins` | UI | `data-links` `util-markdown` | 2 |
| `ui-ge-theme` | UI | `chain` | 1 |
| `ui-ge-pomodoro` | UI | `chain` | 1 |
| `ui-ge-calendar` | UI | `chain` `core-shared` `render-overview` `ui-ge-theme` `ui-guide` | 23 |
| `ui-ge-notes` | UI | `core-i18n` `core-shared` `data-rw` `render-entry` `render-widgets` `util-markdown` | 15 |
| `ui-ge-integrations` | UI | `ai-loop` `ai-retry` `ai-subagent` `ai-tools` `chain` `core` `core-i18n` `core-shared` `crypto` `data-idb` `data-links` `data-migrate` `data-rw` `render-entry` `render-overview` `render-scene-main` `render-scene-sub` `render-widgets` `ui-backup-stats` `ui-daily` `ui-drawer` `ui-ge-api` `ui-ge-calendar` `ui-ge-notes` `ui-ge-plugins` `ui-ge-pomodoro` `ui-ge-theme` `ui-global-events` `ui-guide` `ui-onboarding` `ui-palette` `ui-scene-bind` `util-markdown` | 511 |

## 2. 共享符号（扇出 ≥ 8 个块，不计入依赖边）

| 符号 | 定义于 | 被多少块使用 |
|---|---|---|
| `t` | `core-i18n` | 36 |
| `toast` | `core-shared` | 30 |
| `AppBridge` | `core` | 25 |
| `sanitizeHtml` | `util-markdown` | 21 |
| `SCENARIOS` | `core-shared` | 21 |
| `render` | `render-entry` | 17 |
| `ORDER` | `core-shared` | 17 |
| `getCfg` | `data-links` | 17 |
| `getActiveTasks` | `data-rw` | 15 |
| `UI_ICONS` | `core` | 15 |
| `getTasks` | `data-rw` | 15 |
| `dangerConfirm` | `core-shared` | 12 |
| `active` | `data-links` | 12 |
| `getRec` | `data-rw` | 12 |
| `setActive` | `data-links` | 11 |
| `setTasks` | `data-rw` | 10 |
| `getLinks` | `data-links` | 10 |
| `getActiveProfile` | `data-migrate` | 9 |
| `scCss` | `data-links` | 8 |

> 这些是事实上的"全局助手"。层间倒挂多由它们造成，若要继续解耦，优先从这里动手。

### Core 层出边（必须为 0 —— 核心层零外部依赖）

✓ core 无外部依赖

## 3. 校验结果

- 跨块重复定义：**0** 项
- 循环依赖：**35** 条（ai-loop → ai-tools → ai-retry → ai-loop；ai-retry → ai-tools → ai-retry；ai-subagent → ai-tools → ai-subagent；draw-canvas → render-widgets → draw-canvas；render-entry → render-overview → render-entry）
- 逆层依赖（低层用高层符号）：**20** 条（按「块对」计）
- 逆层依赖（按**符号**计，去重）：**107** 个符号

| 从（层） | 到（层） | 涉及符号 |
|---|---|---|
| `ai-tools`（AI） | `ai-retry`（AI） | `_msgTokens` `chatSuggestHtml` `renderAiReceipts` |
| `ai-tools`（AI） | `ai-subagent`（AI） | `getSubAgent` |
| `draw-canvas`（Draw） | `render-widgets`（Render） | `_uiMode` `applyUIMode` |
| `render-entry`（Render） | `render-overview`（Render） | `renderAuthLogin` `renderAuthRegister` `renderAuthReset` `renderAuthWelcome` `renderChainPage` `renderOverview` … |
| `render-entry`（Render） | `render-scene-main`（Render） | `_featureCardBind` `_hydrateRecImgs` `_miniBarSVG` `_miniLineSVG` `_miniPieSVG` `bindCodeFrontendCard` … |
| `render-entry`（Render） | `render-scene-sub`（Render） | `getHealthRecs` `parseNum` |
| `render-entry`（Render） | `render-widgets`（Render） | `_addDaysStr` `_bindDropImport` `_bindRecordTool` `_bindRecordToolRedirect` `_cadSession` `_csvParse` … |
| `render-overview`（Render） | `render-widgets`（Render） | `openChartStore` |
| `render-scene-main`（Render） | `render-overview`（Render） | `_renderDiagramCanvas` `_renderFinanceStats` `_renderHealthTrend` |
| `ui-drawer`（UI） | `ui-ge-api`（UI） | `getLang` |
| `ui-drawer`（UI） | `ui-ge-theme`（UI） | `createCustomTheme` `exportTheme` `getCurrentTheme` `getCustomThemes` `getScenarioColors` `importTheme` … |
| `ui-drawer`（UI） | `ui-global-events`（UI） | `updateAgentStatus` |
| `ui-global-events`（UI） | `ui-ge-api`（UI） | `setLang` |
| `ui-global-events`（UI） | `ui-ge-calendar`（UI） | `closeDashboardModal` `closeGanttModal` `closeMindmapModal` `openDashboardModal` `openGanttModal` `openMindmapModal` … |
| `ui-global-events`（UI） | `ui-ge-integrations`（UI） | `INTEGRATION_TYPES` `_notifyScrubPersisted` `calendarDisconnect` `githubGistId` `githubHasToken` `githubTokenClear` … |
| `ui-global-events`（UI） | `ui-ge-pomodoro`（UI） | `pauseTracking` `startPomodoro` `stopPomodoro` `stopTracking` |
| `ui-global-events`（UI） | `ui-ge-theme`（UI） | `getCurrentTheme` `setTheme` |
| `ui-onboarding`（UI） | `ui-daily`（UI） | `dailyDigest` |
| `ui-palette`（UI） | `ui-backup-stats`（UI） | `doExportCSV` `doExportMD` |
| `ui-palette`（UI） | `ui-global-events`（UI） | `showMemories` |

> 逆层依赖多为"低层回调/工具被高层注入"的历史耦合，不必然错误；基线策略只拦**新增**项。
