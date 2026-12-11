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

  /** 读模型配置（不含明文 Key）。 */
  getModelConfig: () => ipcRenderer.invoke("prism:get-model-config"),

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

  /** 按需重新打开模型接入浮层（首启引导已改由设置页「模型设置」子页面承担）。 */
  openModelSetup: () => ipcRenderer.invoke("prism:open-model-setup"),

  getAutoLaunch: () => ipcRenderer.invoke("prism:get-autolaunch"),
  setAutoLaunch: (on) => ipcRenderer.invoke("prism:set-autolaunch", Boolean(on)),

  /**
   * 场景桥 —— 把工坊页面自己的能力（29 个场景工具）登记给内核。
   *
   * 登记后，内核就能像调用内置工具一样调用它们，而**数据仍在页面的 localStorage 里**，
   * 用户不必迁移任何东西。
   *
   * @param {Array<{name: string, description: string, parameters: object, requiresApproval?: boolean, readOnly?: boolean}>} specs
   */
  registerSceneTools: (specs) => ipcRenderer.invoke("prism:register-scene-tools", specs),
  /** 注销（页面卸载/场景切换时）。 */
  unregisterSceneTools: () => ipcRenderer.invoke("prism:register-scene-tools", []),

  /**
   * 接收宿主发来的场景工具调用请求（内核要调工坊的能力时）。
   * cb({ id, name, args }) ⇒ 执行后必须调 sceneToolResult 回填，否则宿主会等到超时。
   */
  onSceneToolRequest: (cb) => {
    const handler = (_event, request) => {
      try {
        cb(request);
      } catch {
        /* 回调异常不影响主进程 */
      }
    };
    ipcRenderer.on("prism:scene-tool-request", handler);
    return () => {
      try {
        ipcRenderer.removeListener("prism:scene-tool-request", handler);
      } catch {
        /* 已卸载 */
      }
    };
  },

  /** 回填场景工具的执行结果。 */
  sceneToolResult: (id, content, isError) =>
    ipcRenderer.invoke("prism:scene-tool-result", { id, content, isError: Boolean(isError) }),
});
