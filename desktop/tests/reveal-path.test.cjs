const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, describe, it } = require("node:test");
const { resolveRevealTarget, revealTarget } = require("../lib/reveal-path.js");

describe("desktop reveal-path", () => {
  let root = "";

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "prism-reveal-test-"));
    fs.mkdirSync(path.join(root, "notes"));
    fs.writeFileSync(path.join(root, "notes", "summary.md"), "ok\n", "utf8");
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("resolves a real file inside the workspace and calls showItemInFolder", () => {
    const calls = [];
    const result = revealTarget(root, "notes/summary.md", {
      showItemInFolder: (target) => calls.push(target),
    });
    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(path.basename(calls[0]), "summary.md");
    assert.equal(path.basename(path.dirname(calls[0])), "notes");
  });

  it("rejects escapes, absolute paths, missing files and directories", () => {
    assert.throws(() => resolveRevealTarget(root, "../outside.txt"), /escapes|ENOENT/);
    assert.throws(
      () => resolveRevealTarget(root, path.join(root, "notes", "summary.md")),
      /absolute/,
    );
    assert.throws(() => resolveRevealTarget(root, "notes/missing.md"), /ENOENT/);
    assert.throws(() => resolveRevealTarget(root, "notes"), /not a file/);
    assert.throws(() => resolveRevealTarget("", "notes/summary.md"), /required/);
    assert.throws(() => resolveRevealTarget(root, ""), /required/);
  });

  it("returns a structured failure when the host has no shell support", () => {
    const result = revealTarget(root, "notes/summary.md", {});
    assert.equal(result.ok, false);
    assert.match(result.message, /unavailable/);
  });
});
