/**
 * 桌面更新检查 —— 只读查询 GitHub Releases 中 Prism Agent 自己的发布记录，
 * 与当前 app.getVersion() 比较后如实告知；**不自动下载/安装**（签名与安装由用户
 * 走下载页完成）。旧工坊的 v3.7.x Release 与 Prism Agent 无关，按 tag 前缀过滤，
 * 绝不把旧版本误报成「有新版本」。
 */
const PRISM_RELEASE_PREFIX = "prism-agent-v";
const DEFAULT_RELEASES_URL =
  "https://api.github.com/repos/Levango7/Interaction/releases?per_page=30";

function parseVersion(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    trimmed,
  );
  if (!match) return null;
  return {
    version: trimmed,
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function comparePrerelease(a, b) {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1; // 正式版 > 预发布
  if (b.length === 0) return -1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) return Number(left) < Number(right) ? -1 : 1;
    if (leftNumber) return -1; // 数字标识符 < 字母标识符
    if (rightNumber) return 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

/** semver 比较（支持预发布）：a>b 返回 1，相等 0，a<b 返回 -1；非法输入返回 null。 */
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index]) {
      return left.core[index] > right.core[index] ? 1 : -1;
    }
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

/** 只认 Prism Agent 自己的 release tag：prism-agent-vX.Y.Z[-pre]。 */
function parsePrismReleaseTag(tag) {
  if (typeof tag !== "string" || !tag.startsWith(PRISM_RELEASE_PREFIX)) {
    return null;
  }
  const version = tag.slice(PRISM_RELEASE_PREFIX.length);
  const parsed = parseVersion(version);
  return parsed ? { version: parsed.version, tag } : null;
}

function safeHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function findPrismRelease(releases) {
  if (!Array.isArray(releases)) return null;
  for (const release of releases) {
    if (!release || typeof release !== "object" || release.draft) continue;
    const parsed = parsePrismReleaseTag(release.tag_name);
    if (!parsed) continue;
    return {
      version: parsed.version,
      tag: parsed.tag,
      url: safeHttpsUrl(release.html_url),
      publishedAt:
        typeof release.published_at === "string" ? release.published_at : null,
      notes:
        typeof release.body === "string" ? release.body.slice(0, 2000) : null,
    };
  }
  return null;
}

/**
 * 由当前版本与 releases 列表计算检查结果（纯函数，便于测试）。
 * 找不到任何 Prism Agent release 时 ok=true、latestVersion=null、updateAvailable=false，
 * 并给出「尚无发布记录」的说明——不是错误，也绝不拿旧工坊版本号顶替。
 */
function evaluateUpdate(currentVersion, releases) {
  const current = parseVersion(currentVersion);
  if (!current) {
    return { ok: false, error: "当前版本号无法解析：" + String(currentVersion) };
  }
  const release = findPrismRelease(releases);
  if (!release) {
    return {
      ok: true,
      updateAvailable: false,
      currentVersion: current.version,
      latestVersion: null,
      url: null,
      publishedAt: null,
      notes: null,
      message: "尚无 Prism Agent 桌面版发布记录（旧 v3.7.x 属于旧工坊，不会误报为更新）",
    };
  }
  const updateAvailable = compareVersions(release.version, current.version) === 1;
  return {
    ok: true,
    updateAvailable,
    currentVersion: current.version,
    latestVersion: release.version,
    url: release.url,
    publishedAt: release.publishedAt,
    notes: release.notes,
    message: updateAvailable
      ? "发现新版本 v" + release.version
      : "当前已是最新版本（v" + current.version + "）",
  };
}

/**
 * 联网检查更新（默认读 GitHub Releases API；可用 releasesUrl 覆盖用于测试/镜像）。
 * 任何网络/解析错误都转成 { ok:false, error }，不抛错、不阻塞界面。
 */
async function checkForUpdate({
  currentVersion,
  releasesUrl = DEFAULT_RELEASES_URL,
  fetchImpl = fetch,
  timeoutMs = 8000,
  token,
}) {
  let controller = null;
  let timer = null;
  try {
    controller = new AbortController();
    timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
    const headers = {
      accept: "application/vnd.github+json",
      "user-agent": "PrismAgent-Desktop/" + String(currentVersion || ""),
    };
    if (typeof token === "string" && token.trim()) {
      headers.authorization = "Bearer " + token.trim();
    }
    const response = await fetchImpl(releasesUrl, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        error: "更新服务返回 HTTP " + String(response.status),
      };
    }
    const releases = await response.json();
    if (!Array.isArray(releases)) {
      return { ok: false, error: "更新服务返回格式不正确" };
    }
    return evaluateUpdate(currentVersion, releases);
  } catch (error) {
    if (error && error.name === "AbortError") {
      return { ok: false, error: "检查更新超时，请稍后再试" };
    }
    return {
      ok: false,
      error:
        "检查更新失败：" +
        (error instanceof Error ? error.message : String(error)),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = {
  PRISM_RELEASE_PREFIX,
  DEFAULT_RELEASES_URL,
  parseVersion,
  compareVersions,
  parsePrismReleaseTag,
  evaluateUpdate,
  checkForUpdate,
};
