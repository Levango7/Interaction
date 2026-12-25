# P2 产品项批次（2026-12-26 立项）

四条互不依赖的收尾项；每条独立分支、独立 PR、独立验证与回执。

| 编号 | 事项 | 分支 | 认领 | 状态 |
|---|---|---|---|---|
| P2-A | 桌面设置页多模型 profile 图形化管理 | `feat/prism-desktop-model-profiles` | Levango7 | DONE（PR #131 → main `2d338961`） |
| P2-B | 桌面更新检查与签名/发布口径收口 | `feat/prism-desktop-update` | Levango7 | DONE（PR #133 → main `5f5901f0`） |
| P2-C | 数据备份导出（含前端入口） | `feat/prism-data-export` | Levango7 | DONE（PR #132 → main `73b7a313`） |
| P2-D | 真浏览器端到端冒烟（agent web 关键链路） | `feat/prism-browser-e2e` | Levango7 | DONE（PR #134 → main `8f037d3d`） |

## P2-A 桌面多模型 profile 图形化管理

- 目标：桌面端可保存多个模型 profile（名称 / Base URL / 模型名 / 单价 / Key），一键切换
  生效 profile；Key 继续只走主进程 `safeStorage`，渲染进程只拿 `hasKey`。
- 兼容：老的 `model-config.enc` + `model-key.enc` 单配置在读取时自动迁移为默认 profile，
  旧 IPC `getModelConfig` / `setModelConfig` 行为不变。
- 验收：profile 增删改/切换、迁移、Key 隔离（每 profile 独立加密文件/字段）单测；
  设置页 UI 可选/新建/删除/切换 profile；内核重启后使用生效 profile。
- 主要文件：`desktop/lib/model-config.js`、`desktop/main.js`、`desktop/preload.js`、
  `agent/web/src/components/SettingsView.tsx`、`agent/web/src/lib/desktop.ts`、测试脚本。

## P2-B 桌面更新检查与签名/发布口径

- 目标：桌面端提供「检查更新」能力与诚实的发布口径：读取 GitHub Releases 最新版本并与
  `app.getVersion()` 比较，可打开下载页；不伪造自动安装。签名/发布配置补齐占位与文档
  （有证书环境变量时启用签名，缺证书时明确未签名），不把未签名包谎称已签名。
- 验收：版本比较纯函数单测（semver/预发布）、IPC/preload 校验、Settings 关于区展示更新状态
  与链接；README/CONTRACT 说明签名所需环境变量与未签名状态。

## P2-C 数据备份导出

- 目标：服务端 `GET /api/export` 导出当前内核 SQLite 中的用户数据（sessions / messages /
  tasks / projects / workspaces / memories / notes / schedules / skills / workingStates /
  usage 聚合；**不含**任何密钥、token、审批记录、事件流或宿主凭据），前端设置页
  提供「导出备份」下载 JSON；导出带 schema 版本与时间戳。
- 验收：导出包含会话/消息/任务/记忆/笔记等、明确排除密钥字段；HTTP 测试与 UI 测试；
  大表分页/上限有界。

## P2-D 真浏览器端到端冒烟

- 目标：在真实 Chromium 中打开构建后的 agent web（真实静态服务 + 假内核/真内核 demo），
  验证首页加载、切换视图（历史/任务/记忆·笔记）、发送消息/审批（mock kernel 或 demo）、
  无 console error / 无非预期失败请求。
- 验收：可重复运行的脚本 + CI 或本地脚本入口；失败输出截图/控制台摘要；不依赖外部网络与
  真实模型 Key。
