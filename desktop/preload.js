/**
 * 预加载脚本 —— 在 contextIsolation + sandbox 下向渲染进程暴露**最小且明确**的 API。
 *
 * 两条设计约束：
 * ① **API Key 不进渲染进程**。渲染进程只拿到「有没有配 Key」的布尔值；要改 Key 走
 *    IPC 到主进程，主进程用 safeStorage 落盘。渲染进程永远拿不到明文 Key。
 * ② **一次性 token 通过 IPC 取，不进 URL**。token 放进 URL query 会进历史记录、
 *    可能被日志记下；走 IPC + 内存更干净。
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("prismDesktop", {
  isDesktop: true,

  /**
   * 启动握手：拿到 API 基址、一次性 token、模型配置状态。
   * @returns {Promise<{ hasKey: boolean, needsModelSetup: boolean, base: string,
   *   model: string, temperature: number, priceInput: number|null,
   *   priceOutput: number|null, currency: string, apiBase: string|null,
   *   token: string|null, workspace: string, version: string, platform: string,
   *   isDesktop: true, lastError: string|null }>}
   *   needsModelSetup = !hasKey：为 true 时前端应在设置页高亮「模型设置」并显示引导条；
   *   首启不再自动弹独立接入窗口，无 Key 也先进主界面（demo 内核可用）。
   */
  bootstrap: () => ipcRenderer.invoke("prism:bootstrap"),

  /** 读当前生效模型配置（不含明文 Key）与 profile 摘要列表。 */
  getModelConfig: () => ipcRenderer.invoke("prism:get-model-config"),

  /** 列出全部模型 profile 摘要（不含 Key，只含 hasKey）。 */
  listModelProfiles: () => ipcRenderer.invoke("prism:list-model-profiles"),

  /**
   * 新建或更新一个模型 profile。
   * @param {{ id?: string, name?: string, base?: string, model?: string,
   *   temperature?: number, key?: string | null, priceInput?: number|string,
   *   priceOutput?: number|string, currency?: string }} cfg
   *   id 省略 = 新建；保存当前生效 profile 时内核会重启并重新加载窗口。
   */
  setModelProfile: (cfg) => ipcRenderer.invoke("prism:set-model-profile", cfg),

  /** 切换生效 profile（内核重启并重新加载窗口）。 */
  setActiveModelProfile: (id) =>
    ipcRenderer.invoke("prism:set-active-model-profile", id),

  /** 删除 profile（至少保留一个；删除当前的会自动切到下一个）。 */
  deleteModelProfile: (id) =>
    ipcRenderer.invoke("prism:delete-model-profile", id),

  /**
   * 保存模型配置并重启内核。
   * @param {{ base?: string, model?: string, temperature?: number, key?: string | null,
   *          priceInput?: number|string, priceOutput?: number|string, currency?: string }} cfg
   *        key 省略 = 保留原 Key；key === null 或 "" = 清除 Key。
   *        priceInput/priceOutput 是每百万 token 的价格，两档都填才生效；
   *        都不填 = 清除单价（UI 只显示 token，不显示金额）。
   */
  setModelConfig: (cfg) => ipcRenderer.invoke("prism:set-model-config", cfg),

  /**
   * 测试模型连通性（不保存配置）。
   * Key 只在主进程内存里参与这一次请求，不落盘、不回传渲染进程。
   */
  testModelConnection: (cfg) =>
    ipcRenderer.invoke("prism:test-model-connection", cfg),

  /**
   * 代码托管 token：经 IPC 交主进程 safeStorage 加密保存；
   * 渲染进程只拿 { ok, code? }，永远读不回明文。
   */
  saveGitToken: (provider, token) =>
    ipcRenderer.invoke("prism:save-git-token", provider, token),
  clearGitToken: (provider) =>
    ipcRenderer.invoke("prism:clear-git-token", provider),

  /** 交系统浏览器打开（主进程校验 http/https）。 */
  openExternal: (url) => ipcRenderer.invoke("prism:open-external", url),

  /** 在系统文件夹中定位工作区内的真实文件（主进程重新校验路径）。 */
  revealFile: (workspaceRoot, relativePath) =>
    ipcRenderer.invoke(
      "prism:reveal-file",
      String(workspaceRoot || ""),
      String(relativePath || ""),
    ),

  /** 按需重新打开模型接入浮层（首启引导已改由设置页「模型设置」子页面承担）。 */
  openModelSetup: () => ipcRenderer.invoke("prism:open-model-setup"),

  getAutoLaunch: () => ipcRenderer.invoke("prism:get-autolaunch"),
  setAutoLaunch: (on) => ipcRenderer.invoke("prism:set-autolaunch", Boolean(on)),

  /**
   * 检查更新（只读查询 GitHub Releases 中 prism-agent-v* 发布记录，不自动安装）。
   * 返回 { ok, updateAvailable?, currentVersion?, latestVersion?, url?, message? , error? }。
   */
  checkForUpdates: () => ipcRenderer.invoke("prism:check-for-updates"),
});
