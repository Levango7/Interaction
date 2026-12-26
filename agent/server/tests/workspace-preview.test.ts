import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  MAX_PREVIEW_BYTES,
  readWorkspaceFilePreview,
} from "../src/workspace-preview.js";

describe("readWorkspaceFilePreview", () => {
  let root = "";

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-preview-test-"));
    await fs.mkdir(path.join(root, "notes"), { recursive: true });
    await fs.writeFile(path.join(root, "notes", "summary.md"), "发布摘要\n- 林舟\n", "utf8");
    await fs.writeFile(path.join(root, "binary.bin"), Buffer.from([0x89, 0x50, 0x00, 0x4e]));
    await fs.writeFile(path.join(root, ".env"), "SECRET=1\n", "utf8");
    await fs.writeFile(
      path.join(root, "too-large.txt"),
      "x".repeat(MAX_PREVIEW_BYTES + 1),
      "utf8",
    );
  });

  after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("returns UTF-8 content with normalized path and size", async () => {
    const preview = await readWorkspaceFilePreview(root, "notes/summary.md");
    assert.equal(preview.path, "notes/summary.md");
    assert.equal(preview.content, "发布摘要\n- 林舟\n");
    assert.equal(preview.size, Buffer.byteLength(preview.content));
  });

  it("rejects traversal, absolute paths, missing files, directories and sensitive files", async () => {
    await assert.rejects(readWorkspaceFilePreview(root, "../outside.txt"));
    await assert.rejects(readWorkspaceFilePreview(root, path.join(root, "notes", "summary.md")));
    await assert.rejects(readWorkspaceFilePreview(root, "notes/missing.md"));
    await assert.rejects(readWorkspaceFilePreview(root, "notes"));
    await assert.rejects(readWorkspaceFilePreview(root, ".env"));
    await assert.rejects(readWorkspaceFilePreview(root, "notes/../.env"));
    await assert.rejects(readWorkspaceFilePreview(root, ""));
  });

  it("rejects binary files and files over the preview limit", async () => {
    await assert.rejects(readWorkspaceFilePreview(root, "binary.bin"), /binary/);
    await assert.rejects(readWorkspaceFilePreview(root, "too-large.txt"), /too large/);
  });
});
