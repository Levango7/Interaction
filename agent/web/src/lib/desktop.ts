/**
 * 桌面宿主桥 —— 浏览器态下这些能力不存在，全部走「有就用、没有就当没有」。
 *
 * 设计原则：**渲染进程永远拿不到 API Key 明文**。桌面端只暴露
 * 「有没有配 Key」的布尔值与写入通道，明文 Key 由主进程用 safeStorage 保管。
 */

export interface DesktopBootstrap {
  /** 内核 API 基址（与界面同源），浏览器态为 null。 */
  apiBase: string | null;
  /** 一次性访问令牌，仅本次进程生命周期有效；**不进 URL、不落盘**。 */
  token: string | null;
  hasKey: boolean;
  /** 当前未配 Key：首启引导条与设置页高亮的唯一触发信号。 */
  needsModelSetup: boolean;
  base: string;
  model: string;
  temperature: number;
  /** 主进程返回每百万 token 单价；未配置时为 null。 */
  priceInput?: number | string | null;
  priceOutput?: number | string | null;
  currency?: string;
  workspace: string;
  version: string;
  platform: string;
  isDesktop: boolean;
  lastError: string | null;
}

export interface DesktopModelProfileSummary {
  id: string;
  name: string;
  base: string;
  model: string;
  temperature: number;
  hasKey: boolean;
  active: boolean;
  priceInput: number | null;
  priceOutput: number | null;
  currency: string;
}

export interface DesktopModelConfig {
  profileId?: string;
  profileName?: string;
  base: string;
  model: string;
  temperature: number;
  hasKey: boolean;
  priceInput?: number | string | null;
  priceOutput?: number | string | null;
  currency?: string;
  activeId?: string;
  profiles?: DesktopModelProfileSummary[];
  /** setModelProfile 返回：实际写入的 profile id（即使它不是当前生效 profile）。 */
  savedProfileId?: string;
}

export interface DesktopModelProfileInput {
  id?: string;
  name?: string;
  base?: string;
  model?: string;
  temperature?: number;
  /** 省略 = 保留原 Key；null 或 "" = 清除 Key。 */
  key?: string | null;
  priceInput?: number | string;
  priceOutput?: number | string;
  currency?: string;
}

export interface DesktopModelProfileResult {
  ok: boolean;
  restarted?: boolean;
  profile?: DesktopModelConfig;
  message?: string;
  code?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  updateAvailable?: boolean;
  currentVersion?: string;
  latestVersion?: string | null;
  url?: string | null;
  publishedAt?: string | null;
  notes?: string | null;
  message?: string;
  error?: string;
}

export interface DesktopApi {
  isDesktop: true;
  bootstrap(): Promise<DesktopBootstrap>;
  getModelConfig(): Promise<DesktopModelConfig>;
  listModelProfiles(): Promise<{
    activeId: string;
    profiles: DesktopModelProfileSummary[];
  }>;
  setModelProfile(cfg: DesktopModelProfileInput): Promise<DesktopModelProfileResult>;
  setActiveModelProfile(id: string): Promise<DesktopModelProfileResult>;
  deleteModelProfile(id: string): Promise<DesktopModelProfileResult>;
  setModelConfig(cfg: DesktopModelProfileInput): Promise<{
    ok: boolean;
    hasKey?: boolean;
    message?: string;
    code?: string;
  }>;
  /** 测试连通性：Key 只在主进程内存里参与本次请求，不落盘、不回传。 */
  testModelConnection(cfg: {
    profileId?: string;
    base?: string;
    model?: string;
    key?: string;
  }): Promise<{ ok: boolean; code?: string; message?: string }>;
  /** 代码托管 token：只交给主进程 safeStorage 保存，读不回明文。 */
  saveGitToken(
    provider: string,
    token: string,
  ): Promise<{ ok: boolean; message?: string; code?: string }>;
  clearGitToken(
    provider: string,
  ): Promise<{ ok: boolean; message?: string; code?: string }>;
  openExternal(url: string): Promise<{ ok: boolean }>;
  /** 在系统文件夹中定位当前工作区内的真实文件；主进程重新校验路径。 */
  revealFile(
    workspaceRoot: string,
    relativePath: string,
  ): Promise<{ ok: boolean; message?: string }>;
  /** 按需重新打开模型接入浮层（首启引导已由设置页承担）。 */
  openModelSetup(): Promise<{ ok: boolean }>;
  getAutoLaunch(): Promise<{ openAtLogin: boolean }>;
  setAutoLaunch(on: boolean): Promise<{ openAtLogin: boolean }>;
  /** 检查更新（只读查询，不自动安装）；仅桌面端可用。 */
  checkForUpdates(): Promise<UpdateCheckResult>;
}

declare global {
  interface Window {
    prismDesktop?: DesktopApi;
  }
}

/** 桌面宿主 API；浏览器态返回 null（调用方必须做能力守卫）。 */
export function desktopApi(): DesktopApi | null {
  if (typeof window === "undefined") return null;
  return window.prismDesktop ?? null;
}

export function isDesktop(): boolean {
  return desktopApi() !== null;
}
