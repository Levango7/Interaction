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

  /** 启动握手：拿到 API 基址、一次性 token、模型配置状态。 */
  bootstrap: () => ipcRenderer.invoke("prism:bootstrap"),

  /** 读模型配置（不含明文 Key）。 */
  getModelConfig: () => ipcRenderer.invoke("prism:get-model-config"),

  /**
   * 保存模型配置并重启内核。
   * @param {{ base?: string, model?: string, temperature?: number, key?: string | null }} cfg
   *        key 省略 = 保留原 Key；key === null 或 "" = 清除 Key。
   */
  setModelConfig: (cfg) => ipcRenderer.invoke("prism:set-model-config", cfg),

  /** 交系统浏览器打开（主进程校验 http/https）。 */
  openExternal: (url) => ipcRenderer.invoke("prism:open-external", url),

  /** 打开桌面端自带的「模型接入」窗口 —— 模型配置的**唯一**入口。 */
  openModelSetup: () => ipcRenderer.invoke("prism:open-model-setup"),

  getAutoLaunch: () => ipcRenderer.invoke("prism:get-autolaunch"),
  setAutoLaunch: (on) => ipcRenderer.invoke("prism:set-autolaunch", Boolean(on)),
});
