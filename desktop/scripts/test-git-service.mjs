#!/usr/bin/env node
/**
 * 执行器 git 服务回归（PR-028 P0，CLOUD-GIT-1；不需要 Electron/外网）。
 *
 * 覆盖：URL/分支/env 安全规则、HTTP 鉴权与 Origin 拒绝、本地 bare repo 端到端
 * （clone → status/branches/diff → 快进 pull → 分叉 pull 409 不 merge）、
 * 目录逃逸/符号链接逃逸、非仓库目录、并发同目标串行锁、hooks 禁用、token 不泄露。
 *
 * 用法：node --test desktop/scripts/test-git-service.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { LocalShellExecutor } = require("../lib/shell-executor.js");
const {
  isAllowedGitUrl,
  isSafeBranch,
  buildGitArgs,
  buildGitEnv,
  parseStatusPorcelainV1,
} = require("../lib/git-service.js");

const TOKEN = "test-git-executor-token";
const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Prism Test",
  GIT_AUTHOR_EMAIL: "prism-test@example.com",
  GIT_COMMITTER_NAME: "Prism Test",
  GIT_COMMITTER_EMAIL: "prism-test@example.com",
};

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function readText(file) {
  return (await fs.readFile(file, "utf8")).replace(/\r\n/g, "\n");
}

async function makeRemote(baseDir, branch = "main") {
  const seed = path.join(baseDir, "seed");
  const remote = path.join(baseDir, "remote.git");
  await fs.mkdir(seed, { recursive: true });
  git(seed, ["init", "-b", branch]);
  await fs.writeFile(path.join(seed, "a.txt"), "hello v1\n");
  git(seed, ["add", "a.txt"]);
  git(seed, ["commit", "-m", "initial"]);
  git(baseDir, ["init", "--bare", remote]);
  git(remote, ["symbolic-ref", "HEAD", "refs/heads/" + branch]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "-u", "origin", branch]);
  return { seed, remote, branch, url: pathToFileURL(remote).href };
}

async function withExecutor(options, fn) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "prism-git-test-"));
  const root = path.join(base, "root");
  await fs.mkdir(root, { recursive: true });
  const executor = new LocalShellExecutor({
    root,
    token: TOKEN,
    ...options,
    git: { allowFileUrls: true, ...(options.git || {}) },
  });
  await executor.start();
  try {
    return await fn({ executor, root, base });
  } finally {
    await executor.stop();
    await fs.rm(base, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function gitRequest(executor, method, pathname, body, headers = {}) {
  const init = {
    method,
    headers: { authorization: "Bearer " + TOKEN, ...headers },
  };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await fetch(executor.url + pathname, init);
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, body: payload };
}

test("URL 白名单 / 分支校验 / auth 只进 env 不进 argv", () => {
  assert.equal(isAllowedGitUrl("https://github.com/acme/repo.git"), true);
  assert.equal(isAllowedGitUrl("https://gitlab.com/acme/repo"), true);
  assert.equal(isAllowedGitUrl("https://gitee.com/acme/repo"), true);
  assert.equal(isAllowedGitUrl("http://github.com/acme/repo"), false);
  assert.equal(isAllowedGitUrl("https://evil.example/acme/repo"), false);
  assert.equal(isAllowedGitUrl("https://user:pass@github.com/acme/repo"), false);
  assert.equal(isAllowedGitUrl("https://github.com:8443/acme/repo"), false);
  assert.equal(isAllowedGitUrl("https://github.com/"), false);
  assert.equal(isAllowedGitUrl("file:///tmp/repo"), false);
  assert.equal(isAllowedGitUrl("file:///tmp/repo", { allowFileUrls: true }), true);

  assert.equal(isSafeBranch("main"), true);
  assert.equal(isSafeBranch("release/v1.2"), true);
  assert.equal(isSafeBranch("-upload-pack=evil"), false);
  assert.equal(isSafeBranch("a..b"), false);
  assert.equal(isSafeBranch("feature/.hidden"), false);

  const secret = "Bearer SUPER_SECRET_TOKEN";
  const env = buildGitEnv({ PATH: process.env.PATH, GIT_DIR: "/x" }, secret);
  assert.equal(env.GIT_CONFIG_COUNT, "1");
  assert.equal(env.GIT_CONFIG_KEY_0, "http.extraHeader");
  assert.equal(env.GIT_CONFIG_VALUE_0, secret);
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.GIT_DIR, undefined);

  const args = buildGitArgs(["clone", "https://github.com/acme/repo.git", "/tmp/x"], {
    emptyHooksDir: "/tmp/hooks",
  });
  assert.ok(!args.join(" ").includes("SUPER_SECRET_TOKEN"), "token 不得进入 argv");
  assert.ok(args.includes("core.hooksPath=/tmp/hooks"));
  assert.ok(args.includes("credential.helper="));
  assert.ok(args.includes("http.followRedirects=false"));

  const parsed = parseStatusPorcelainV1(
    "## main...origin/main [ahead 1, behind 2]\n M a.txt\n?? b.txt\n",
  );
  assert.equal(parsed.branch, "main");
  assert.equal(parsed.upstream, "origin/main");
  assert.equal(parsed.ahead, 1);
  assert.equal(parsed.behind, 2);
  assert.equal(parsed.clean, false);
  assert.equal(parsed.entries.length, 2);
});

test("git 路由鉴权 / Origin / 方法 / body / 未知路径 / 目录逃逸", async () => {
  await withExecutor({}, async ({ executor }) => {
    const noAuth = await fetch(executor.url + "/git/status?dir=.");
    assert.equal(noAuth.status, 401);

    const origin = await fetch(executor.url + "/git/status?dir=.", {
      headers: { authorization: "Bearer " + TOKEN, origin: "http://evil.example" },
    });
    assert.equal(origin.status, 403);

    const wrongMethod = await gitRequest(executor, "GET", "/git/clone");
    assert.equal(wrongMethod.status, 405);

    const badType = await fetch(executor.url + "/git/clone", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "text/plain" },
      body: "{}",
    });
    assert.equal(badType.status, 415);

    const badJson = await fetch(executor.url + "/git/clone", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: "{",
    });
    assert.equal(badJson.status, 400);

    const nonObject = await fetch(executor.url + "/git/clone", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: "null",
    });
    assert.equal(nonObject.status, 400);
    assert.equal((await nonObject.json()).error, "git_bad_request");

    const unknown = await gitRequest(executor, "GET", "/git/nope?dir=.");
    assert.equal(unknown.status, 404);

    const outside = await gitRequest(executor, "GET", "/git/status?dir=../");
    assert.equal(outside.status, 400);
    assert.equal(outside.body.error, "git_path_outside_root");
  });
});

test("本地 bare repo 端到端：clone → status/branches/diff → 快进 pull → 分叉 409", async () => {
  await withExecutor({}, async ({ executor, root, base }) => {
    const { seed, url, branch } = await makeRemote(path.join(base, "remote-home"));
    const clone = await gitRequest(executor, "POST", "/git/clone", {
      url,
      dir: "cloud/test/repo",
      branch,
    });
    assert.equal(clone.status, 200, JSON.stringify(clone.body));
    assert.equal(clone.body.ok, true);
    const cloneDir = path.join(root, "cloud", "test", "repo");
    assert.equal(await readText(path.join(cloneDir, "a.txt")), "hello v1\n");

    const target = path.join(cloneDir, "a.txt");
    const again = await gitRequest(executor, "POST", "/git/clone", {
      url,
      dir: "cloud/test/repo",
      branch,
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, "git_target_not_empty");

    const st = await gitRequest(executor, "GET", "/git/status?dir=cloud/test/repo");
    assert.equal(st.status, 200);
    assert.equal(st.body.branch, "main");
    assert.equal(st.body.clean, true);

    const branches = await gitRequest(executor, "GET", "/git/branches?dir=cloud/test/repo");
    assert.equal(branches.status, 200);
    assert.ok(branches.body.local.includes("main"));
    assert.ok(branches.body.remote.some((name) => name.endsWith("/main")));

    await fs.writeFile(target, "local dirty\n");
    const dirty = await gitRequest(executor, "GET", "/git/status?dir=cloud/test/repo");
    assert.equal(dirty.body.clean, false);
    assert.ok(dirty.body.entries.some((entry) => entry.path.includes("a.txt")));
    const diff = await gitRequest(executor, "GET", "/git/diff?dir=cloud/test/repo");
    assert.equal(diff.status, 200);
    assert.match(diff.body.stat, /a\.txt/);
    git(cloneDir, ["checkout", "--", "a.txt"]);

    // 禁用仓库 hooks：post-merge 若被执行会写 marker
    const marker = path.join(cloneDir, "hook-ran.txt");
    const hookPath = path.join(cloneDir, ".git", "hooks", "post-merge");
    await fs.mkdir(path.dirname(hookPath), { recursive: true });
    await fs.writeFile(
      hookPath,
      '#!/bin/sh\necho ran > "' + marker.replace(/\\/g, "/") + '"\n',
    );
    await fs.chmod(hookPath, 0o755).catch(() => undefined);

    await fs.writeFile(path.join(seed, "a.txt"), "hello v2\n");
    git(seed, ["add", "a.txt"]);
    git(seed, ["commit", "-m", "v2"]);
    git(seed, ["push"]);
    const pull = await gitRequest(executor, "POST", "/git/pull", { dir: "cloud/test/repo" });
    assert.equal(pull.status, 200, JSON.stringify(pull.body));
    assert.equal(await readText(target), "hello v2\n");
    assert.equal(
      await fs
        .access(marker)
        .then(() => true)
        .catch(() => false),
      false,
      "仓库 hooks 必须被 core.hooksPath 空目录禁用",
    );

    // 本地与远端分叉 → 409 not_fast_forward，不产生 merge
    await fs.writeFile(target, "local v3\n");
    git(cloneDir, ["add", "a.txt"]);
    git(cloneDir, ["commit", "-m", "local v3"]);
    await fs.writeFile(path.join(seed, "a.txt"), "remote v3\n");
    git(seed, ["add", "a.txt"]);
    git(seed, ["commit", "-m", "remote v3"]);
    git(seed, ["push"]);
    const conflict = await gitRequest(executor, "POST", "/git/pull", { dir: "cloud/test/repo" });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, "git_pull_not_fast_forward");
    assert.equal(await readText(target), "local v3\n");
    const diverged = await gitRequest(executor, "GET", "/git/status?dir=cloud/test/repo");
    assert.equal(diverged.status, 200);
    assert.ok(diverged.body.ahead >= 1 && diverged.body.behind >= 1);
  });
});

test("commit/push 端到端：commit 需有改动且固定 argv；push 到 bare；远端领先 push 409", async () => {
  await withExecutor({}, async ({ executor, root, base }) => {
    const { seed, remote, url, branch } = await makeRemote(path.join(base, "remote-home"));
    const clone = await gitRequest(executor, "POST", "/git/clone", {
      url,
      dir: "cloud/push/repo",
      branch,
    });
    assert.equal(clone.status, 200, JSON.stringify(clone.body));
    const cloneDir = path.join(root, "cloud", "push", "repo");
    git(cloneDir, ["config", "user.name", "Prism Test"]);
    git(cloneDir, ["config", "user.email", "prism-test@example.com"]);

    const empty = await gitRequest(executor, "POST", "/git/commit", {
      dir: "cloud/push/repo",
      message: "empty",
    });
    assert.equal(empty.status, 409);
    assert.equal(empty.body.error, "git_nothing_to_commit");

    await fs.writeFile(path.join(cloneDir, "a.txt"), "pushed v1\n");
    const commit = await gitRequest(executor, "POST", "/git/commit", {
      dir: "cloud/push/repo",
      message: "update a.txt",
    });
    assert.equal(commit.status, 200, JSON.stringify(commit.body));
    const push = await gitRequest(executor, "POST", "/git/push", {
      dir: "cloud/push/repo",
      authHeader: "Bearer SECRET_PUSH",
    });
    assert.equal(push.status, 200, JSON.stringify(push.body));
    assert.match(git(remote, ["log", "-1", "--pretty=%s", "refs/heads/" + branch]), /update a\.txt/);
    assert.ok(!JSON.stringify(push.body).includes("SECRET_PUSH"));

    git(seed, ["pull", "--ff-only"]);
    await fs.writeFile(path.join(seed, "a.txt"), "remote ahead\n");
    git(seed, ["add", "a.txt"]);
    git(seed, ["commit", "-m", "remote ahead"]);
    git(seed, ["push"]);
    await fs.writeFile(path.join(cloneDir, "b.txt"), "local change\n");
    const commit2 = await gitRequest(executor, "POST", "/git/commit", {
      dir: "cloud/push/repo",
      message: "local b",
    });
    assert.equal(commit2.status, 200);
    const rejected = await gitRequest(executor, "POST", "/git/push", {
      dir: "cloud/push/repo",
    });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.error, "git_push_rejected");
    assert.match(git(remote, ["log", "-1", "--pretty=%s", "refs/heads/" + branch]), /remote ahead/);
  });
});

test("目录逃逸 / 符号链接逃逸 / 非仓库目录 / URL 拒绝 / token 不泄露", async () => {
  await withExecutor({}, async ({ executor, root, base }) => {
    const { url, branch } = await makeRemote(path.join(base, "remote-home"));

    const traversal = await gitRequest(executor, "POST", "/git/clone", {
      url,
      dir: "../escape",
      branch,
    });
    assert.equal(traversal.status, 400);
    assert.equal(traversal.body.error, "git_path_outside_root");

    const absoluteOutside = await gitRequest(executor, "POST", "/git/clone", {
      url,
      dir: path.join(base, "elsewhere"),
      branch,
    });
    assert.equal(absoluteOutside.status, 400);
    assert.equal(absoluteOutside.body.error, "git_path_outside_root");

    const linkPath = path.join(root, "link");
    let linked = true;
    try {
      await fs.mkdir(path.join(base, "outside"), { recursive: true });
      await fs.symlink(
        path.join(base, "outside"),
        linkPath,
        process.platform === "win32" ? "junction" : "dir",
      );
    } catch {
      linked = false;
    }
    if (linked) {
      const viaLink = await gitRequest(executor, "POST", "/git/clone", {
        url,
        dir: "link/repo",
        branch,
      });
      assert.equal(viaLink.status, 400);
      assert.equal(viaLink.body.error, "git_path_outside_root");
    }

    const notRepo = await gitRequest(executor, "GET", "/git/status?dir=.");
    assert.equal(notRepo.status, 400);
    assert.equal(notRepo.body.error, "git_not_repository");

    const badUrl = await gitRequest(executor, "POST", "/git/clone", {
      url: "https://evil.example/a/b.git",
      dir: "cloud/evil",
    });
    assert.equal(badUrl.status, 400);
    assert.equal(badUrl.body.error, "git_url_not_allowed");

    const secret = "Bearer SUPER_SECRET_VALUE";
    const missing = pathToFileURL(path.join(base, "missing.git")).href;
    const failed = await gitRequest(executor, "POST", "/git/clone", {
      url: missing,
      dir: "cloud/missing",
      authHeader: secret,
    });
    assert.equal(failed.status, 502);
    assert.equal(failed.body.error, "git_clone_failed");
    assert.ok(!JSON.stringify(failed.body).includes("SUPER_SECRET_VALUE"), "错误详情不得回显 token");
  });
});

test("checkout 分支切换：干净树成功；脏树 409；不存在分支 404；非法分支 400", async () => {
  await withExecutor({}, async ({ executor, root, base }) => {
    const { url, branch } = await makeRemote(path.join(base, "remote-home"));
    const clone = await gitRequest(executor, "POST", "/git/clone", {
      url,
      dir: "cloud/checkout/repo",
      branch,
    });
    assert.equal(clone.status, 200, JSON.stringify(clone.body));
    const cloneDir = path.join(root, "cloud", "checkout", "repo");
    git(cloneDir, ["branch", "feature"]);

    const switched = await gitRequest(executor, "POST", "/git/checkout", {
      dir: "cloud/checkout/repo",
      branch: "feature",
    });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    const st = await gitRequest(executor, "GET", "/git/status?dir=cloud/checkout/repo");
    assert.equal(st.body.branch, "feature");

    await fs.writeFile(path.join(cloneDir, "a.txt"), "dirty\n");
    const dirty = await gitRequest(executor, "POST", "/git/checkout", {
      dir: "cloud/checkout/repo",
      branch,
    });
    assert.equal(dirty.status, 409);
    assert.equal(dirty.body.error, "git_checkout_dirty");
    git(cloneDir, ["checkout", "--", "a.txt"]);

    const missing = await gitRequest(executor, "POST", "/git/checkout", {
      dir: "cloud/checkout/repo",
      branch: "no-such-branch",
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, "git_branch_not_found");

    const bad = await gitRequest(executor, "POST", "/git/checkout", {
      dir: "cloud/checkout/repo",
      branch: "-b evil",
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, "git_invalid_branch");
  });
});

test("同一目标并发 clone 被串行锁拦住：一个成功一个 409", async () => {
  await withExecutor({}, async ({ executor, base }) => {
    const { url, branch } = await makeRemote(path.join(base, "remote-home"));
    const body = { url, dir: "cloud/race/repo", branch };
    const [a, b] = await Promise.all([
      gitRequest(executor, "POST", "/git/clone", body),
      gitRequest(executor, "POST", "/git/clone", body),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [200, 409]);
  });
});
