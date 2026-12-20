import dns from "node:dns/promises";
import net from "node:net";

/**
 * 网络目标安全校验（SSRF 防护）—— Prism 内核（TS）侧实现。
 *
 * 规则集与 `scripts/lint-server-ssrf.mjs` 的行为样本同口径，移植自旧服务端
 * `server/src/tools-fetch.js` 的 `_netHostForbidden`（该函数与 `electron/main.js`
 * 刻意各持一份同口径实现）。本文件是内核侧的对应实现：**判定哲学一致 ——
 * 「任何能到达私网的表示法都要拦」，而不是「枚举私网长什么样」**。
 *
 * 三层校验，层层 fail-closed：
 *   1. `checkUrl` —— 字符串级：协议只放 http/https、拒 userinfo、主机名过私网规则；
 *   2. `netHostForbidden` —— 主机名私网判定（回环/私网/链路本地/CGNAT/元数据/
 *      IPv4-mapped IPv6 各种写法/localhost/.local/.localhost/.internal）；
 *   3. `resolveHostAllowed` —— DNS 解析后判 IP，堵 `localtest.me` 这类
 *      「主机名是公网域名、解析到私网」的绕过（lint 脚本明确指出这是静态门禁
 *      覆盖不到的缺口，只能在运行时补）。
 */

export class NetSafetyError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "NetSafetyError";
    this.code = code;
  }
}

/** 主机名层面的私网判定（字符串级，不做 DNS）。与 lint 样本同口径。 */
export function netHostForbidden(host: string): boolean {
  let h = String(host || "").toLowerCase();
  if (!h) return true;
  /* 判定前先规范化表示法：WHATWG URL 不会把 [::ffff:7f00:1] 展开成点分，
     私网规则只认点分/单冒号，故先手工展开 IPv4-mapped IPv6 的各种写法。 */
  h = h.replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (mapped) {
    const hi = parseInt(mapped[1] ?? "0", 16);
    const lo = parseInt(mapped[2] ?? "0", 16);
    h =
      ((hi >> 8) & 255) +
      "." +
      (hi & 255) +
      "." +
      ((lo >> 8) & 255) +
      "." +
      (lo & 255);
  } else {
    const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
    if (dotted) h = dotted[1] ?? "";
  }
  if (
    h === "localhost" ||
    /\.local$/.test(h) ||
    /\.localhost$/.test(h) ||
    /\.internal$/.test(h)
  ) {
    return true;
  }
  if (
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^0\./.test(h)
  ) {
    return true;
  }
  /* CGNAT 100.64/10（RFC 6598）：同属「能到达运营商内网」。 */
  const cg = /^100\.(\d+)\./.exec(h);
  if (cg && +(cg[1] ?? 0) >= 64 && +(cg[1] ?? 0) <= 127) return true;
  const p2 = /^172\.(\d+)\./.exec(h);
  if (p2 && +(p2[1] ?? 0) >= 16 && +(p2[1] ?? 0) <= 31) return true;
  if (
    h === "::1" ||
    /^f[cd][0-9a-f]{2}:/i.test(h) ||
    /^fe[89ab][0-9a-f]:/i.test(h)
  ) {
    return true;
  }
  return false;
}

/** 已解析 IP 的私网判定（DNS 解析后调用）。 */
export function ipForbidden(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return netHostForbidden(ip);
  if (family !== 6) return false;
  const v6 = ip.toLowerCase();
  if (v6 === "::1") return true;
  if (v6.startsWith("fc") || v6.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(v6)) return true; // 链路本地 fe80::/10
  if (v6.startsWith("::ffff:")) {
    const tail = v6.slice("::ffff:".length);
    if (net.isIP(tail) === 4) return netHostForbidden(tail);
    const mapped = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (mapped) {
      const hi = parseInt(mapped[1] ?? "0", 16);
      const lo = parseInt(mapped[2] ?? "0", 16);
      return netHostForbidden(
        ((hi >> 8) & 255) +
          "." +
          (hi & 255) +
          "." +
          ((lo >> 8) & 255) +
          "." +
          (lo & 255),
      );
    }
  }
  return false;
}

export interface CheckedUrl {
  url: URL;
}

/** 一次 DNS 解析的结果，随后直接交给连接层 pin 住，不能再二次解析。 */
export interface ResolvedAddress {
  address: string;
  family: number;
}

export type CheckResult = CheckedUrl | { error: string };

/**
 * 字符串级 URL 校验：协议、userinfo、主机名私网规则。
 * `allowHosts` 是显式白名单（联调/内网部署的逃生舱），列进白名单的主机跳过私网检查。
 */
export function checkUrl(raw: string, allowHosts: ReadonlySet<string>): CheckResult {
  let u: URL;
  try {
    u = new URL(String(raw || ""));
  } catch {
    return { error: "bad_url" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    return { error: "http_https_only" };
  }
  if (u.username || u.password) {
    return { error: "userinfo_forbidden" };
  }
  const host = u.hostname.toLowerCase();
  if (allowHosts.has(host)) return { url: u };
  if (netHostForbidden(host)) return { error: "forbidden_host" };
  return { url: u };
}

/**
 * DNS 解析级校验：解析主机名后逐个判 IP，堵「公网域名解析到私网」的绕过。
 * 白名单主机直接放行；解析失败一律拒绝（fail-closed）。
 *
 * 返回**已校验的地址列表**，调用方必须把连接 pin 到这些地址之一；
 * 只返回 boolean 再交给 fetch 重新解析会有 DNS rebinding 的 TOCTOU 窗口。
 */
export async function resolveHostAddresses(
  hostname: string,
  allowHosts: ReadonlySet<string>,
): Promise<ResolvedAddress[] | null> {
  const host = hostname.toLowerCase();
  const allowed = allowHosts.has(host);
  if (!allowed && netHostForbidden(host)) return null;
  let addrs: ResolvedAddress[];
  try {
    addrs = (await dns.lookup(host, { all: true })) as ResolvedAddress[];
  } catch {
    return null;
  }
  if (addrs.length === 0) return null;
  if (!allowed) {
    for (const addr of addrs) {
      if (ipForbidden(addr.address)) return null;
    }
  }
  return addrs;
}

/** 兼容旧调用方：仅需“是否可访问”的 bool。新连接代码请用 resolveHostAddresses。 */
export async function resolveHostAllowed(
  hostname: string,
  allowHosts: ReadonlySet<string>,
): Promise<boolean> {
  return (await resolveHostAddresses(hostname, allowHosts)) !== null;
}
