import { z } from "zod";
import {
  NetSafetyError,
  checkUrl,
  resolveHostAllowed,
} from "./net-safety.js";
import type { ToolContext, ToolDefinition, ToolResult } from "./types.js";

/**
 * 联网工具（PR-009）：web_search / web_fetch 迁入内核。
 *
 * 安全口径（与旧服务端 tools-fetch.js 同源）：
 *   · 三层 SSRF 防护：字符串级 checkUrl → DNS 解析级 resolveHostAllowed；
 *     重定向**手动跟随且每一跳都重新校验**（redirect:"manual"），
 *     302 跳内网 = 拒绝，不跟随；
 *   · 响应体积上限 + 超时上限；
 *   · 失败如实回报（ok:false + error 码），绝不伪造结果；
 *   · allowHosts 是显式白名单（默认空）：只为「内网部署 + 联调」开口子。
 *
 * web_search 默认走 DuckDuckGo Instant Answer API（无需密钥）；
 * 也可经 AGENT_WEB_SEARCH_ENDPOINT 配置自定义 endpoint（{q} 占位符）。
 */

export interface WebToolsConfig {
  /** 联网检索总开关；false 时 web_search 如实回报未启用。 */
  searchEnabled: boolean;
  /** 自定义搜索 endpoint（{q} 占位符）；空 = DuckDuckGo。 */
  searchEndpoint?: string;
  /** 显式放行主机白名单（联调/内网部署逃生舱；默认空）。 */
  allowHosts: string[];
  /** web_fetch 响应体积上限（字节）。 */
  fetchMaxBytes: number;
  /** web_fetch 超时（毫秒）。 */
  fetchTimeoutMs: number;
  /** web_fetch 手动跟随重定向上限。 */
  maxRedirects: number;
}

export const DEFAULT_FETCH_MAX_BYTES = 1024 * 1024;
export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_REDIRECTS = 3;

const SEARCH_LIMIT_DEFAULT = 5;
const SEARCH_LIMIT_MAX = 20;
const FETCH_TEXT_CAP = 40_000;

const webSearchSchema = z.object({
  query: z.string().min(1).max(500),
  engine: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(SEARCH_LIMIT_MAX).optional(),
});

const webFetchSchema = z.object({
  url: z.string().min(1).max(2000),
  selector: z.string().max(200).optional(),
});

function netError(code: string, detail?: string): ToolResult {
  return {
    content: JSON.stringify({
      ok: false,
      error: code,
      ...(detail ? { detail } : {}),
    }),
    isError: true,
  };
}

function buildSearchUrl(
  query: string,
  engine: string | undefined,
  configuredEndpoint: string | undefined,
): { url?: string; error?: string } {
  if (engine && engine.startsWith("http")) {
    return { url: engine.replace("{q}", encodeURIComponent(query)) };
  }
  if (!engine || engine === "duckduckgo" || engine === "ddg") {
    const endpoint = configuredEndpoint || "https://api.duckduckgo.com/";
    const sep = endpoint.includes("?") ? "&" : "?";
    return {
      url:
        endpoint +
        sep +
        "q=" +
        encodeURIComponent(query) +
        "&format=json&no_html=1&skip_disambig=1",
    };
  }
  return { error: "unknown_engine" };
}

/** DuckDuckGo Instant Answer 响应解析：AbstractText + RelatedTopics。 */
function parseSearchResults(
  data: unknown,
  limit: number,
): Array<{ title: string; snippet: string; url: string }> {
  const results: Array<{ title: string; snippet: string; url: string }> = [];
  if (!data || typeof data !== "object") return results;
  const obj = data as Record<string, unknown>;
  const abstractText =
    typeof obj.AbstractText === "string" ? obj.AbstractText : "";
  if (abstractText) {
    results.push({
      title:
        typeof obj.Heading === "string" && obj.Heading
          ? obj.Heading
          : "DuckDuckGo",
      snippet: abstractText,
      url: typeof obj.AbstractURL === "string" ? obj.AbstractURL : "",
    });
  }
  if (Array.isArray(obj.RelatedTopics)) {
    for (const topic of obj.RelatedTopics) {
      if (results.length >= limit) break;
      if (topic && typeof topic === "object") {
        const t = topic as Record<string, unknown>;
        const text = typeof t.Text === "string" ? t.Text : "";
        const firstUrl = typeof t.FirstURL === "string" ? t.FirstURL : "";
        if (text && firstUrl) {
          results.push({
            title: text.split(" - ")[0] || text,
            snippet: text,
            url: firstUrl,
          });
        }
      }
    }
  }
  return results.slice(0, limit);
}

/** 从 HTML 提取 <title>。 */
function extractTitle(html: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? (m[1] ?? "").trim() : "";
}

/** 去 script/style + 标签 + 常见实体，折叠空白。 */
function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 极简 CSS selector 提取：仅支持 `#id` / `.class` / `tag` 三种简单形式。
 * 复合/属性选择器不受支持 —— 如实回报 selector_unsupported，不静默吞掉。
 */
function extractBySelector(
  html: string,
  selector: string,
): { text: string; error?: string } {
  let re: RegExp;
  if (/^#[\w-]+$/.test(selector)) {
    const id = selector.slice(1);
    re = new RegExp(
      "<([a-z][a-z0-9]*)[^>]*\\bid\\s*=\\s*[\"']" + id + "[\"'][^>]*>([\\s\\S]*?)</\\1>",
      "i",
    );
  } else if (/^\.[\w-]+$/.test(selector)) {
    const cls = selector.slice(1);
    re = new RegExp(
      "<([a-z][a-z0-9]*)[^>]*\\bclass\\s*=\\s*[\"'][^\"']*\\b" +
        cls +
        "\\b[^\"']*[\"'][^>]*>([\\s\\S]*?)</\\1>",
      "i",
    );
  } else if (/^[a-z][a-z0-9]*$/i.test(selector)) {
    re = new RegExp(
      "<" + selector + "\\b[^>]*>([\\s\\S]*?)</" + selector + ">",
      "i",
    );
  } else {
    return { text: "", error: "selector_unsupported" };
  }
  const match = re.exec(html);
  if (!match) return { text: "" };
  return { text: stripHtml(match[2] ?? match[1] ?? "") };
}

/** 读取响应体并强制体积上限（流式，超上限即停）。 */
async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; tooLarge: boolean; size: number }> {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    return { text: "", tooLarge: true, size: declared };
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (text.length > maxBytes) {
      return { text: "", tooLarge: true, size: text.length };
    }
    return { text, tooLarge: false, size: text.length };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        return { text: "", tooLarge: true, size: total };
      }
      chunks.push(value);
    }
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return { text, tooLarge: false, size: total };
}

export function createWebTools(config: WebToolsConfig): ToolDefinition[] {
  const allowHosts = new Set(
    config.allowHosts.map((host) => host.toLowerCase()),
  );

  const webSearchTool: ToolDefinition = {
    name: "web_search",
    description:
      "Search the web (query). Returns a list of hits with title/snippet/url. " +
      "Read-only. Fails honestly when no search provider is configured or the " +
      "request is blocked by SSRF protection.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keywords" },
        engine: {
          type: "string",
          description:
            "Search engine id (duckduckgo/ddg, default) or a full http(s) endpoint URL with a {q} placeholder",
        },
        limit: {
          type: "number",
          description: "Max hits (default 5, max 20)",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    requiresApproval: false,
    readOnly: true,
    parallelSafe: true,
    maxResultBytes: 60_000,
    source: "builtin",
    parse(input) {
      return webSearchSchema.parse(input);
    },
    async invoke(input, ctx) {
      if (!config.searchEnabled) {
        return netError(
          "search_disabled",
          "web search is disabled by configuration",
        );
      }
      const query = String(input.query ?? "").trim();
      const engine =
        typeof input.engine === "string" ? input.engine : undefined;
      const limit =
        typeof input.limit === "number"
          ? Math.min(SEARCH_LIMIT_MAX, Math.max(1, input.limit))
          : SEARCH_LIMIT_DEFAULT;

      const built = buildSearchUrl(query, engine, config.searchEndpoint);
      if (built.error) {
        return netError(built.error, "engine: " + String(engine));
      }
      const checked = checkUrl(built.url ?? "", allowHosts);
      if ("error" in checked) {
        return netError(checked.error, built.url);
      }
      if (!(await resolveHostAllowed(checked.url.hostname, allowHosts))) {
        return netError("forbidden_host", checked.url.hostname);
      }

      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new NetSafetyError("timeout", "search timeout")),
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      let response: Response;
      try {
        response = await fetch(checked.url.href, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
      } catch (error) {
        clearTimeout(timer);
        if (ctx.signal.aborted) {
          return netError("aborted", "search aborted by run signal");
        }
        return netError(
          error instanceof NetSafetyError ? error.code : "search_failed",
          error instanceof Error ? error.message : String(error),
        );
      }
      clearTimeout(timer);
      if (!response.ok) {
        return netError("search_failed", "HTTP " + String(response.status));
      }
      let data: unknown;
      try {
        data = await response.json();
      } catch (error) {
        return netError(
          "search_failed",
          "invalid search response: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
      const results = parseSearchResults(data, limit);
      return {
        content: JSON.stringify({
          ok: true,
          count: results.length,
          results,
        }),
      };
    },
  };

  const webFetchTool: ToolDefinition = {
    name: "web_fetch",
    description:
      "Fetch a URL (http/https) and return its text content (tags stripped). " +
      "Optional selector extracts a sub-section (#id, .class or tag). " +
      "Read-only. SSRF protection blocks internal/loopback/metadata targets; " +
      "response size and timeout are capped. Fails honestly, never fabricates.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "The URL to fetch (http/https)" },
        selector: {
          type: "string",
          description:
            "Optional simple CSS selector (#id, .class or tag) to extract a sub-section",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
    requiresApproval: false,
    readOnly: true,
    parallelSafe: true,
    maxResultBytes: 60_000,
    source: "builtin",
    parse(input) {
      return webFetchSchema.parse(input);
    },
    async invoke(input, ctx) {
      const raw = String(input.url ?? "").trim();
      const selector =
        typeof input.selector === "string" ? input.selector : undefined;

      const checked = checkUrl(raw, allowHosts);
      if ("error" in checked) {
        return netError(checked.error, raw);
      }

      let current = checked.url;
      let response: Response | null = null;
      for (let hop = 0; ; hop++) {
        if (!(await resolveHostAllowed(current.hostname, allowHosts))) {
          return netError("forbidden_host", current.hostname);
        }
        const controller = new AbortController();
        const timer = setTimeout(
          () =>
            controller.abort(new NetSafetyError("timeout", "fetch timeout")),
          config.fetchTimeoutMs,
        );
        try {
          response = await fetch(current.href, {
            method: "GET",
            redirect: "manual",
            signal: controller.signal,
            headers: {
              accept:
                "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
            },
          });
        } catch (error) {
          clearTimeout(timer);
          if (ctx.signal.aborted) {
            return netError("aborted", "fetch aborted by run signal");
          }
          return netError(
            error instanceof NetSafetyError ? error.code : "fetch_failed",
            error instanceof Error ? error.message : String(error),
          );
        }
        clearTimeout(timer);
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) {
            return netError("bad_redirect", current.href);
          }
          if (hop >= config.maxRedirects) {
            return netError("too_many_redirects", current.href);
          }
          let next: URL;
          try {
            next = new URL(location, current.href);
          } catch {
            return netError("bad_redirect", location);
          }
          const nextChecked = checkUrl(next.href, allowHosts);
          if ("error" in nextChecked) {
            /* 302 跳内网 = 拒绝，不跟随。 */
            return netError("forbidden_redirect", next.href);
          }
          current = nextChecked.url;
          continue;
        }
        break;
      }

      if (!response) {
        return netError("fetch_failed", "no response");
      }
      if (response.status === 204 || response.status === 304) {
        return {
          content: JSON.stringify({
            ok: true,
            title: "",
            text: "",
            length: 0,
            status: response.status,
            finalUrl: current.href,
          }),
        };
      }
      if (!response.ok) {
        return netError("http_error", "HTTP " + String(response.status));
      }

      const body = await readCapped(response, config.fetchMaxBytes);
      if (body.tooLarge) {
        return netError("too_large", "size " + String(body.size));
      }

      let text: string;
      if (selector) {
        const extracted = extractBySelector(body.text, selector);
        if (extracted.error) {
          return netError(extracted.error, selector);
        }
        text = extracted.text;
      } else {
        text = stripHtml(body.text);
      }
      if (text.length > FETCH_TEXT_CAP) {
        text = text.slice(0, FETCH_TEXT_CAP) + "...[truncated]";
      }
      return {
        content: JSON.stringify({
          ok: true,
          title: extractTitle(body.text),
          text,
          length: text.length,
          status: response.status,
          finalUrl: current.href,
        }),
      };
    },
  };

  return [webSearchTool, webFetchTool];
}

export const webTools = createWebTools({
  searchEnabled: true,
  allowHosts: [],
  fetchMaxBytes: DEFAULT_FETCH_MAX_BYTES,
  fetchTimeoutMs: DEFAULT_FETCH_TIMEOUT_MS,
  maxRedirects: DEFAULT_MAX_REDIRECTS,
});
