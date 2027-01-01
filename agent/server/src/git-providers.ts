/**
 * 云端代码托管仓库（GitHub / GitLab / Gitee）——只读的账号连接与仓库列表。
 *
 * 安全边界：
 * ① 只访问固定的三家 API 基址，用户不能传 URL（无 SSRF 面）；
 * ② token 只存在内核进程内存里（重启即失效）；桌面端可另用 safeStorage 持久化后
 *    在启动时回填，内核自己不落盘；
 * ③ 响应体积与超时都有上限，非 2xx 不猜结果，原样报错误码。
 *
 * 这里只做「连接账号 + 列仓库」；云端工作区/克隆尚未实现，UI 必须如实标注。
 */

export type GitProviderId = "github" | "gitlab" | "gitee";

export interface GitProviderStatus {
  provider: GitProviderId;
  label: string;
  connected: boolean;
  login?: string;
  name?: string;
}

export interface GitRepo {
  id: string;
  name: string;
  fullName: string;
  private: boolean;
  url: string;
  defaultBranch: string;
  updatedAt: string;
}

interface ProviderConfig {
  id: GitProviderId;
  label: string;
  base: string;
  userPath: string;
  reposPath: string;
  headers(token: string): Record<string, string>;
  parseUser(payload: unknown): { login: string; name: string };
  parseRepo(payload: unknown): GitRepo | null;
}

const MAX_RESPONSE_BYTES = 2_000_000;
const REQUEST_TIMEOUT_MS = 10_000;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

const providers: Record<GitProviderId, ProviderConfig> = {
  github: {
    id: "github",
    label: "GitHub",
    base: "https://api.github.com",
    userPath: "/user",
    reposPath: "/user/repos?per_page=100&sort=updated",
    headers(token) {
      return {
        authorization: "Bearer " + token,
        accept: "application/vnd.github+json",
        "user-agent": "prism-agent",
        "x-github-api-version": "2022-11-28",
      };
    },
    parseUser(payload) {
      const record = asRecord(payload);
      return {
        login: str(record.login),
        name: str(record.name, str(record.login)),
      };
    },
    parseRepo(payload) {
      const record = asRecord(payload);
      const fullName = str(record.full_name);
      if (!fullName) return null;
      return {
        id: String(record.id ?? fullName),
        name: str(record.name, fullName),
        fullName,
        private: record.private === true,
        url: str(record.html_url),
        defaultBranch: str(record.default_branch, "main"),
        updatedAt: str(record.updated_at),
      };
    },
  },
  gitlab: {
    id: "gitlab",
    label: "GitLab",
    base: "https://gitlab.com/api/v4",
    userPath: "/user",
    reposPath: "/projects?membership=true&per_page=100&order_by=last_activity_at",
    headers(token) {
      return { "private-token": token, accept: "application/json" };
    },
    parseUser(payload) {
      const record = asRecord(payload);
      return {
        login: str(record.username),
        name: str(record.name, str(record.username)),
      };
    },
    parseRepo(payload) {
      const record = asRecord(payload);
      const fullName = str(record.path_with_namespace);
      if (!fullName) return null;
      return {
        id: String(record.id ?? fullName),
        name: str(record.name, fullName),
        fullName,
        private: str(record.visibility) !== "public",
        url: str(record.web_url),
        defaultBranch: str(record.default_branch, "main"),
        updatedAt: str(record.last_activity_at),
      };
    },
  },
  gitee: {
    id: "gitee",
    label: "Gitee",
    base: "https://gitee.com/api/v5",
    userPath: "/user",
    reposPath: "/user/repos?per_page=100&sort=updated",
    headers(token) {
      return { authorization: "token " + token, accept: "application/json" };
    },
    parseUser(payload) {
      const record = asRecord(payload);
      return {
        login: str(record.login),
        name: str(record.name, str(record.login)),
      };
    },
    parseRepo(payload) {
      const record = asRecord(payload);
      const fullName = str(record.full_name);
      if (!fullName) return null;
      return {
        id: String(record.id ?? fullName),
        name: str(record.name, fullName),
        fullName,
        private: record.private === true,
        url: str(record.html_url),
        defaultBranch: str(record.default_branch, "master"),
        updatedAt: str(record.updated_at),
      };
    },
  },
};

export function isGitProvider(value: unknown): value is GitProviderId {
  return value === "github" || value === "gitlab" || value === "gitee";
}

/** git smart HTTP 的 Basic Authorization 头（GitHub 用 x-access-token，其余 oauth2）。 */
export function gitAuthHeader(provider: GitProviderId, token: string): string {
  const username = provider === "github" ? "x-access-token" : "oauth2";
  return "Basic " + Buffer.from(username + ":" + token, "utf8").toString("base64");
}

interface Connection {
  token: string;
  login: string;
  name: string;
}

export class GitRepository {
  private readonly connections = new Map<GitProviderId, Connection>();

  status(): GitProviderStatus[] {
    return (Object.keys(providers) as GitProviderId[]).map((id) => {
      const connection = this.connections.get(id);
      return {
        provider: id,
        label: providers[id].label,
        connected: Boolean(connection),
        ...(connection
          ? { login: connection.login, name: connection.name }
          : {}),
      };
    });
  }

  async connect(provider: GitProviderId, token: string): Promise<GitProviderStatus> {
    const trimmed = token.trim();
    if (!trimmed) throw new Error("token is empty");
    if (trimmed.length > 500) throw new Error("token is too long");
    if (/\s/.test(trimmed)) throw new Error("token must not contain whitespace");
    const config = providers[provider];
    const response = await this.request(config, config.userPath, trimmed);
    if (!response.ok) {
      throw new Error(
        response.status === 401 || response.status === 403
          ? "token rejected by " + config.label
          : config.label + " returned HTTP " + String(response.status),
      );
    }
    const user = config.parseUser(response.body);
    if (!user.login) throw new Error(config.label + " response has no login");
    this.connections.set(provider, { token: trimmed, login: user.login, name: user.name });
    return {
      provider,
      label: config.label,
      connected: true,
      login: user.login,
      name: user.name,
    };
  }

  disconnect(provider: GitProviderId): void {
    this.connections.delete(provider);
  }

  /**
   * 给执行器 `/git/*` 的 `authHeader`（clone/fetch/pull 用）。
   * token 只在这里拼成 Basic，不进模型、不进 URL、不进日志；未连接返回 undefined。
   */
  authHeaderFor(provider: GitProviderId): string | undefined {
    const connection = this.connections.get(provider);
    if (!connection) return undefined;
    return gitAuthHeader(provider, connection.token);
  }

  async listRepos(provider: GitProviderId): Promise<GitRepo[]> {
    const config = providers[provider];
    const connection = this.connections.get(provider);
    if (!connection) throw new Error("not connected: " + config.label);
    const response = await this.request(config, config.reposPath, connection.token);
    if (!response.ok) {
      throw new Error(config.label + " returned HTTP " + String(response.status));
    }
    if (!Array.isArray(response.body)) {
      throw new Error(config.label + " returned an unexpected response");
    }
    const repos: GitRepo[] = [];
    for (const item of response.body) {
      const repo = config.parseRepo(item);
      if (repo) repos.push(repo);
      if (repos.length >= 100) break;
    }
    return repos;
  }

  private async request(
    config: ProviderConfig,
    pathname: string,
    token: string,
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(config.base + pathname, {
        method: "GET",
        headers: config.headers(token),
        signal: controller.signal,
        redirect: "error",
      });
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
        throw new Error(config.label + " response is too large");
      }
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      return { ok: response.ok, status: response.status, body };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(config.label + " request timed out", { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
