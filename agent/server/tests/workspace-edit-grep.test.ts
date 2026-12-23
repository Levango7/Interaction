import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ToolRegistry } from "../src/tool-registry.js";

let root: string;
let tools: ToolRegistry;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-tools-"));
  tools = new ToolRegistry();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** 测试辅助：只接受工作区内的相对路径，越界直接抛错。 */
function targetOf(relative: string): string {
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error("test path escapes root: " + relative);
  }
  return target;
}

async function write(relative: string, content: string): Promise<void> {
  const target = targetOf(relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, "utf8");
}

function dispatch(name: string, input: Record<string, unknown>) {
  return tools.dispatch(name, input, {
    sessionId: "test-session",
    workspaceRoot: root,
    signal: new AbortController().signal,
    updatePlan: () => undefined,
  });
}

describe("workspace_grep", () => {
  it("按字面量跨文件搜索，返回路径/行/列并可被 glob 过滤", async () => {
    await write("src/a.ts", "const TODO = 1;\nconst done = 2;\n");
    await write("src/b.md", "TODO in docs\n");
    await write("other.txt", "TODO outside glob\n");

    const result = await dispatch("workspace_grep", {
      pattern: "TODO",
      glob: "*.ts",
      fixed: true,
    });
    assert.notEqual(result.isError, true);
    const payload = JSON.parse(result.content) as {
      matchCount: number;
      matches: Array<{ path: string; line: number; column: number }>;
    };
    assert.equal(payload.matchCount, 1);
    assert.equal(payload.matches[0]?.path.replaceAll("\\", "/"), "src/a.ts");
    assert.equal(payload.matches[0]?.line, 1);
    assert.equal(payload.matches[0]?.column, 7);
  });

  it("支持正则、大小写开关与结果上限截断", async () => {
    await write("log.txt", "err1\nerr2\nERR3\n");
    const result = await dispatch("workspace_grep", {
      pattern: "^err\\d$",
      caseSensitive: false,
      maxResults: 2,
    });
    assert.notEqual(result.isError, true);
    const payload = JSON.parse(result.content) as {
      matchCount: number;
      truncated: boolean;
    };
    assert.equal(payload.matchCount, 2);
    assert.equal(payload.truncated, true);
  });

  it("非法模式与敏感路径被拒绝", async () => {
    const invalid = await dispatch("workspace_grep", { pattern: "[unclosed" });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content, /missing \]|invalid/);

    const sensitive = await dispatch("workspace_grep", { pattern: "x", path: ".env" });
    assert.equal(sensitive.isError, true);
    assert.match(sensitive.content, /sensitive paths/);
  });
});

describe("workspace_edit", () => {
  it("唯一命中时只替换目标处，其余内容逐字不变", async () => {
    const original = "alpha\nbeta\ngamma\n";
    await write("doc.txt", original);
    const result = await dispatch("workspace_edit", {
      path: "doc.txt",
      oldText: "beta",
      newText: "BETA",
    });
    assert.notEqual(result.isError, true);
    assert.equal(
      (JSON.parse(result.content) as Record<string, unknown>).verified,
      true,
    );
    assert.equal(await fs.readFile(targetOf("doc.txt"), "utf8"), "alpha\nBETA\ngamma\n");
  });

  it("多处命中默认拒绝，replaceAll 才全改", async () => {
    await write("dup.txt", "x x x");
    const rejected = await dispatch("workspace_edit", {
      path: "dup.txt",
      oldText: "x",
      newText: "y",
    });
    assert.equal(rejected.isError, true);
    assert.match(rejected.content, /occurs 3 times/);

    const all = await dispatch("workspace_edit", {
      path: "dup.txt",
      oldText: "x",
      newText: "y",
      replaceAll: true,
    });
    assert.notEqual(all.isError, true);
    assert.equal(await fs.readFile(targetOf("dup.txt"), "utf8"), "y y y");
  });

  it("未命中/不存在/敏感路径都失败且不改文件", async () => {
    await write("doc.txt", "hello");
    const missing = await dispatch("workspace_edit", {
      path: "doc.txt",
      oldText: "absent",
      newText: "x",
    });
    assert.equal(missing.isError, true);
    assert.match(missing.content, /not found/);
    assert.equal(await fs.readFile(targetOf("doc.txt"), "utf8"), "hello");

    const absentFile = await dispatch("workspace_edit", {
      path: "nope.txt",
      oldText: "a",
      newText: "b",
    });
    assert.equal(absentFile.isError, true);

    const sensitive = await dispatch("workspace_edit", {
      path: ".env",
      oldText: "a",
      newText: "b",
    });
    assert.equal(sensitive.isError, true);
    assert.match(sensitive.content, /sensitive paths/);
  });
});

describe("workspace_move / workspace_delete", () => {
  it("移动文件后旧路径不存在、新路径内容不变", async () => {
    await write("old/name.txt", "content");
    const result = await dispatch("workspace_move", {
      from: "old/name.txt",
      to: "new/renamed.txt",
    });
    assert.notEqual(result.isError, true);
    assert.equal(
      (JSON.parse(result.content) as Record<string, unknown>).verified,
      true,
    );
    await assert.rejects(fs.stat(targetOf("old/name.txt")));
    assert.equal(await fs.readFile(targetOf("new/renamed.txt"), "utf8"), "content");
  });

  it("目标已存在默认拒绝，overwrite=true 才覆盖", async () => {
    await write("a.txt", "a");
    await write("b.txt", "b");
    const rejected = await dispatch("workspace_move", { from: "a.txt", to: "b.txt" });
    assert.equal(rejected.isError, true);
    assert.match(rejected.content, /already exists/);

    const overwritten = await dispatch("workspace_move", {
      from: "a.txt",
      to: "b.txt",
      overwrite: true,
    });
    assert.notEqual(overwritten.isError, true);
    assert.equal(await fs.readFile(targetOf("b.txt"), "utf8"), "a");
  });

  it("删除目录默认拒绝（recursive 要求），敏感路径拒绝", async () => {
    await write("dir/inner.txt", "x");
    const rejected = await dispatch("workspace_delete", { path: "dir" });
    assert.equal(rejected.isError, true);
    assert.match(rejected.content, /recursive=true/);

    const deleted = await dispatch("workspace_delete", { path: "dir", recursive: true });
    assert.notEqual(deleted.isError, true);
    const deletedPayload = JSON.parse(deleted.content) as Record<string, unknown>;
    assert.equal(deletedPayload.verified, true);
    assert.equal(typeof deletedPayload.trashedTo, "string");
    await assert.rejects(fs.stat(targetOf("dir")));

    // 进回收站后内容仍在，可用 workspace_move 恢复
    const trashedTo = String(deletedPayload.trashedTo);
    assert.match(trashedTo, /^\.trash\//);
    assert.equal(await fs.readFile(targetOf(trashedTo + "/inner.txt"), "utf8"), "x");
    const restored = await dispatch("workspace_move", {
      from: trashedTo,
      to: "restored-dir",
    });
    assert.notEqual(restored.isError, true);
    assert.equal(await fs.readFile(targetOf("restored-dir/inner.txt"), "utf8"), "x");

    const sensitive = await dispatch("workspace_delete", { path: ".env" });
    assert.equal(sensitive.isError, true);
    assert.match(sensitive.content, /sensitive paths/);
  });

  it("回收站条目本身可永久清理，且列表/搜索跳过 .trash", async () => {
    await write("note.txt", "secret draft");
    const deleted = await dispatch("workspace_delete", { path: "note.txt" });
    const payload = JSON.parse(deleted.content) as { trashedTo: string };
    assert.equal(payload.trashedTo.startsWith(".trash/"), true);

    const listed = await dispatch("workspace_list", {});
    const listPayload = JSON.parse(listed.content) as {
      entries: Array<{ name: string }>;
    };
    assert.equal(
      listPayload.entries.some((entry) => entry.name === ".trash"),
      false,
    );
    const grepped = await dispatch("workspace_grep", {
      pattern: "secret",
      fixed: true,
    });
    assert.equal(JSON.parse(grepped.content).matchCount, 0);

    const purged = await dispatch("workspace_delete", { path: payload.trashedTo });
    assert.notEqual(purged.isError, true);
    await assert.rejects(fs.stat(targetOf(payload.trashedTo)));
  });
});
