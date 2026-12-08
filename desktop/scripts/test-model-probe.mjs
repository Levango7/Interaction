// model-probe 单测：本地 mock 服务器，零外网。
// 用法：node desktop/scripts/test-model-probe.mjs
import http from "node:http";
import assert from "node:assert";
import { testModelConnection } from "../lib/model-probe.js";

let failures = 0;
function check(label, condition) {
  if (condition) {
    process.stdout.write("PASS " + label + "\n");
  } else {
    failures += 1;
    process.stdout.write("FAIL " + label + "\n");
  }
}

const servers = [];
function startMock(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    servers.push(server);
    server.listen(0, "127.0.0.1", () =>
      resolve("http://127.0.0.1:" + server.address().port),
    );
  });
}

async function main() {
  // ① 连通成功
  const okBase = await startMock((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "pong" } }] }));
  });
  const ok = await testModelConnection({
    base: okBase,
    model: "m",
    key: "k",
  });
  check("连通成功 ok", ok.ok === true && ok.code === "ok");

  // ② 401 → 可读中文
  const unauthBase = await startMock((req, res) => {
    res.writeHead(401);
    res.end();
  });
  const unauth = await testModelConnection({
    base: unauthBase,
    model: "m",
    key: "bad",
  });
  check(
    "401 报「密钥被拒绝」",
    unauth.ok === false && /密钥被拒绝/.test(unauth.message),
  );

  // ③ 404 → 端点提示
  const notFoundBase = await startMock((req, res) => {
    res.writeHead(404);
    res.end();
  });
  const notFound = await testModelConnection({
    base: notFoundBase,
    model: "m",
    key: "k",
  });
  check(
    "404 报「端点不存在」",
    notFound.ok === false && /端点不存在/.test(notFound.message),
  );

  // ④ 缺 Base URL
  const noBase = await testModelConnection({ key: "k" });
  check(
    "缺 Base URL 被拒",
    noBase.ok === false && noBase.code === "missing_base_url",
  );

  // ⑤ 缺 Key
  const noKey = await testModelConnection({ base: "https://example.com/v1" });
  check("缺 Key 被拒", noKey.ok === false && noKey.code === "missing_key");

  // ⑥ 非法 Base URL
  const badBase = await testModelConnection({
    base: "ftp://x",
    model: "m",
    key: "k",
  });
  check(
    "非法 Base URL 被拒",
    badBase.ok === false && badBase.code === "invalid_base_url",
  );

  // ⑦ 连接拒绝（端口无服务）
  const refused = await testModelConnection({
    base: "http://127.0.0.1:1",
    model: "m",
    key: "k",
    timeoutMs: 3000,
  });
  check(
    "连接拒绝报「无法连接」",
    refused.ok === false && /无法连接/.test(refused.message),
  );

  // ⑧ 补全 /chat/completions
  const seen = [];
  const echoBase = await startMock((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await testModelConnection({ base: echoBase + "/v1", key: "k" });
  check(
    "路径补 /chat/completions",
    seen.length === 1 && seen[0] === "/v1/chat/completions",
  );

  if (failures > 0) {
    process.stdout.write("PROBE TEST FAIL " + failures + "\n");
    process.exitCode = 1;
  } else {
    process.stdout.write("PROBE TEST PASS\n");
  }
  for (const server of servers) {
    try {
      server.close();
    } catch {
      /* ignore */
    }
  }
}

main().catch((error) => {
  process.stderr.write("probe test error: " + (error?.stack ?? error) + "\n");
  process.exitCode = 1;
});
