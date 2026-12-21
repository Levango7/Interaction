import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";

describe("messages (session_id, seq) 唯一性与老库迁移", () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-message-seq-"));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("新库建立唯一索引，addMessage 连续分配递增 seq", async () => {
    const dbPath = path.join(root, "agent.db");
    const store = new AgentStore(dbPath);
    const session = store.createSession({
      model: "fake",
      workspace: root,
    });
    const first = store.addMessage({
      sessionId: session.id,
      role: "user",
      content: "a",
    });
    const second = store.addMessage({
      sessionId: session.id,
      role: "assistant",
      content: "b",
    });
    assert.deepEqual([first.seq, second.seq], [1, 2]);
    store.close();

    const raw = new DatabaseSync(dbPath);
    assert.throws(() =>
      raw
        .prepare(
          `INSERT INTO messages (id, session_id, seq, role, content, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("dup", session.id, 1, "user", "dup", Date.now()),
    );
    raw.close();
  });

  it("老库重复 seq 启动迁移时按原顺序重排并换成唯一索引", async () => {
    const dbPath = path.join(root, "legacy.db");
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(
      `CREATE TABLE messages (
         id TEXT PRIMARY KEY,
         session_id TEXT NOT NULL,
         seq INTEGER NOT NULL,
         role TEXT NOT NULL,
         content TEXT NOT NULL,
         tool_calls TEXT,
         tool_call_id TEXT,
         tool_name TEXT,
         parts TEXT,
         created_at INTEGER NOT NULL
       );
       CREATE INDEX idx_messages_session_seq ON messages(session_id, seq);
       INSERT INTO messages (id, session_id, seq, role, content, created_at) VALUES
         ('m1', 's1', 1, 'user', 'first', 1000),
         ('m3', 's1', 2, 'assistant', 'third', 3000),
         ('m2', 's1', 1, 'assistant', 'second', 2000);`,
    );
    legacy.close();

    const store = new AgentStore(dbPath);
    const messages = store.listMessages("s1");
    assert.deepEqual(
      messages.map((message) => [message.id, message.seq]),
      [
        ["m1", 1],
        ["m2", 2],
        ["m3", 3],
      ],
    );
    store.close();

    const raw = new DatabaseSync(dbPath);
    const index = raw
      .prepare(
        `SELECT sql FROM sqlite_master
         WHERE type = 'index' AND name = 'idx_messages_session_seq'`,
      )
      .get() as { sql: string };
    assert.match(index.sql, /CREATE UNIQUE INDEX/i);
    assert.throws(() =>
      raw
        .prepare(
          `INSERT INTO messages (id, session_id, seq, role, content, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("dup", "s1", 1, "user", "dup", Date.now()),
    );
    raw.close();
  });
});
