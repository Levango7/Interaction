# 设置页子页面修复 · 真机取证探针

> 来源：`docs/design/settings-subpage-repair.md` 契约 §6 的验收实现。
> 用途：记录 2026-12-09 设置页三类修复（使用统计/版本真面板、9 个诚实占位卡、3 处跳转文案）的**真机取证方法与判据**，供复现与回归。

## 脚本清单

| 脚本 | 作用 |
|---|---|
| `audit-settings.mjs` | 逐项点击设置页全部 26 个分类，抓主区 DOM 状态 + 典型页截图（初次审查） |
| `probe-buttons.mjs` | 探测当前页所有按钮，找设置页入口 |
| `diag-bundle.mjs` | 诊断窗口实际加载的 bundle hash（排查"改了源码但假红"） |
| `diag-nav-sync.mjs` | 用真实鼠标点击验证左侧导航高亮与主区内容同步 |
| `regress-model-subpage.mjs` | 回归前一笔「模型配置改设置页子页面」判据未回退 |
| `verify-repair.mjs` | 首版复验（26 条口径，含已修的假绿判据，保留作历史） |
| `verify-repair-v2.mjs` | **现行复验**：逐条对齐契约 §6 全部 32 条判据，A2 用诚实态判据、全程真实鼠标点击 |

## 运行环境（重要）

这些是**本机取证脚本**，不是产品代码，含硬编码的本地绝对路径，换机器需改两处：

1. `playwright-core` 路径：`require("F:/Agent/.../_probe/prism-desktop-verify/node_modules/playwright-core")`
   —— 用任意 playwright-core 实例即可，无需下载浏览器（走 CDP 连接现成的 Electron 窗口）。
2. CDP 端口：`http://127.0.0.1:9231`，由 desktop 窗口以 `--remote-debugging-port=9231` 启动。

## 复验步骤

```bash
# 1. 构建最新 web 产物，并同步到 desktop 实际加载的目录
cd agent/web && node ../node_modules/vite/bin/vite.js build
cp -r dist/assets/* ../../desktop/web/dist/assets/ && cp dist/index.html ../../desktop/web/dist/

# 2. 启动干净 user-data 的 Electron 窗口（CDP 9231）
env -u ELECTRON_RUN_AS_NODE PRISM_LEGACY_USER_DATA=<clean-dir> \
  <electron.exe> <desktop-dir> --remote-debugging-port=9231

# 3. 跑复验（脚本会先 reload 确保加载新 bundle hash）
node agent/scripts/probe/settings-repair/verify-repair-v2.mjs
```

## 判据口径（诚实声明）

- `verify-repair-v2.mjs` 输出 `PASS / FAIL / N/A` 三态：**N/A 表示当前环境无法触发，不计入通过率**。本环境有 3 条 N/A：A5（demo 未配单价，无 cost 分支）、A8 与 B5（desktop 恒连内核，无 health=null 分支）——这三支由 `settings-view.test.tsx` 单测覆盖。
- A2 判据区分"真实 token 数字"与"明确无数据态（— + demo/无会话说明）"，避免把占位符当真实数据判绿。
- 截图前断言"左侧导航高亮 == 主区 h1"，避免脚本伪点击造成的错位假象。

## 为何入库

探针产物按项目惯例放 `_probe/`（gitignore），本次按用户要求把取证脚本留档到仓库，随修复一起可追溯。脚本不含任何密钥或凭据（入库前已扫描）。
