import path from "node:path";

export interface WorkspaceRootPolicy {
  /** 是否允许使用该工作区根。 */
  allowed: boolean;
  /** 是否位于 AGENT_WORKSPACE 之外（即使被允许也要审计）。 */
  external: boolean;
  /** 判定理由 —— 直接回给调用方，不做「无理由拒绝」。 */
  reason: string;
}

export interface WorkspaceRootPolicyOptions {
  /** AGENT_WORKSPACE 的绝对路径。 */
  base: string;
  /** 内核是否只绑在 loopback。 */
  isLoopback: boolean;
  /** AGENT_ALLOW_EXTERNAL_WORKSPACE=1 时显式放行全部场景。 */
  allowExternal: boolean;
}

/**
 * 工作区根路径策略。
 *
 * 威胁模型要说清楚，否则这条规则会变成「凭感觉的安全」：
 * ① **loopback（本机）**：同用户进程本来就能直接读这些文件，内核在这里**不构成提权**；
 *    而且 UI 本来就允许用户把项目指向任意目录（`ProjectsView` 的 root 输入框，
 *    是产品意图不是 bug）。⇒ 本机放行，但**落审计**并在响应里标 `external: true`，
 *    让界面能如实显示「这个工作区在默认工作区之外」。
 * ② **非 loopback（对外暴露）**：持有 token 的远端调用方若能把工作区指向 `C:\Users`，
 *    就能借内核把任意文件读进模型上下文——这是**真的提权**，必须拦。
 * ③ **逃生门** `AGENT_ALLOW_EXTERNAL_WORKSPACE=1`：显式放行全部场景（自建部署常用）。
 */
export function workspaceRootPolicy(
  root: string,
  options: WorkspaceRootPolicyOptions,
): WorkspaceRootPolicy {
  const base = path.resolve(options.base);
  const resolved = path.resolve(root);
  const inside = resolved === base || resolved.startsWith(base + path.sep);
  if (inside) {
    return {
      allowed: true,
      external: false,
      reason: "workspace root is inside AGENT_WORKSPACE",
    };
  }
  if (options.allowExternal) {
    return {
      allowed: true,
      external: true,
      reason: "external workspace allowed by AGENT_ALLOW_EXTERNAL_WORKSPACE",
    };
  }
  if (!options.isLoopback) {
    return {
      allowed: false,
      external: true,
      reason:
        "workspace root is outside AGENT_WORKSPACE and the kernel is not bound " +
        "to loopback. Set AGENT_ALLOW_EXTERNAL_WORKSPACE=1 to allow it explicitly.",
    };
  }
  return {
    allowed: true,
    external: true,
    reason: "workspace root is outside AGENT_WORKSPACE (loopback kernel, audited)",
  };
}
