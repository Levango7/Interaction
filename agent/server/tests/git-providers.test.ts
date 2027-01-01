import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GitRepository, gitAuthHeader, isGitProvider } from "../src/git-providers.js";

describe("git providers", () => {
  it("只认识 github / gitlab / gitee", () => {
    assert.equal(isGitProvider("github"), true);
    assert.equal(isGitProvider("gitlab"), true);
    assert.equal(isGitProvider("gitee"), true);
    assert.equal(isGitProvider("bitbucket"), false);
    assert.equal(isGitProvider(null), false);
  });

  it("初始三家都未连接，disconnect 幂等", () => {
    const repos = new GitRepository();
    const status = repos.status();
    assert.equal(status.length, 3);
    assert.equal(
      status.every((item) => item.connected === false),
      true,
    );
    repos.disconnect("github");
    assert.equal(repos.status()[0]?.connected, false);
  });

  it("空 token / 含空白 token 在发网络请求前就被拒绝", async () => {
    const repos = new GitRepository();
    await assert.rejects(repos.connect("github", "   "), /token is empty/);
    await assert.rejects(repos.connect("github", "a b c"), /whitespace/);
    await assert.rejects(repos.connect("github", "x".repeat(501)), /too long/);
  });

  it("未连接时列仓库直接失败", async () => {
    const repos = new GitRepository();
    await assert.rejects(repos.listRepos("gitlab"), /not connected/);
    assert.equal(repos.authHeaderFor("github"), undefined);
  });

  it("gitAuthHeader 按 provider 拼 Basic：GitHub x-access-token、其余 oauth2", () => {
    assert.equal(
      Buffer.from(gitAuthHeader("github", "tok").slice(6), "base64").toString("utf8"),
      "x-access-token:tok",
    );
    assert.equal(
      Buffer.from(gitAuthHeader("gitlab", "tok").slice(6), "base64").toString("utf8"),
      "oauth2:tok",
    );
    assert.equal(
      Buffer.from(gitAuthHeader("gitee", "tok").slice(6), "base64").toString("utf8"),
      "oauth2:tok",
    );
  });
});
