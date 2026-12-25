import { useCallback, useEffect, useState } from "react";
import {
  deleteMemory,
  deleteNote,
  getMemories,
  getNotes,
} from "../lib/api.js";
import { errorMessage } from "../lib/errorMessage.js";
import { relativeTime } from "../lib/format.js";
import type { Memory, Note } from "../lib/types.js";
import { Icon } from "./Icon.js";

type LibraryTab = "memories" | "notes";

const tabs: Array<{ id: LibraryTab; label: string; icon: "layers" | "file" }> = [
  { id: "memories", label: "记忆", icon: "layers" },
  { id: "notes", label: "笔记", icon: "file" },
];

function scopeLabel(scope: string): string {
  if (scope === "global") return "全局";
  if (scope.startsWith("project:")) {
    return "项目 · " + scope.slice("project:".length, "project:".length + 8);
  }
  if (scope.startsWith("session:")) {
    return "会话 · " + scope.slice("session:".length, "session:".length + 8);
  }
  return scope;
}

/** 记忆与笔记：展示模型通过 remember / note_add 写入的长期条目，可删除（不在这里编辑）。 */
export function MemoryView() {
  const [tab, setTab] = useState<LibraryTab>("memories");
  const [memories, setMemories] = useState<Memory[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [memoryData, noteData] = await Promise.all([
        getMemories(),
        getNotes(),
      ]);
      setMemories(memoryData.memories);
      setNotes(noteData.notes);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const removeMemory = async (id: string) => {
    if (!window.confirm("删除这条记忆？删除后不可恢复。")) return;
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      await deleteMemory(id);
      setMemories((current) => current.filter((item) => item.id !== id));
      setNotice("已删除记忆");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  };

  const removeNote = async (note: Note) => {
    if (!window.confirm("删除笔记「" + note.title + "」？删除后不可恢复。")) return;
    setBusyId(note.id);
    setError(null);
    setNotice(null);
    try {
      await deleteNote(note.id);
      setNotes((current) => current.filter((item) => item.id !== note.id));
      setNotice("已删除笔记「" + note.title + "」");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">记忆</span>
          <h1>记忆与笔记</h1>
          <p>
            模型在对话中通过 <code>remember</code> / <code>note_add</code> 写入的长期条目。
            这里可以查看与删除；新增与修改仍由对话中的工具完成。
          </p>
        </div>
        <div className="view-stat">
          <strong>{memories.length + notes.length}</strong>
          <span>条目</span>
        </div>
      </header>

      <div className="extension-tabs" role="tablist" aria-label="记忆与笔记类型">
        {tabs.map((item) => (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={tab === item.id}
            className={tab === item.id ? "is-active" : ""}
            onClick={() => setTab(item.id)}
          >
            <Icon name={item.icon} size={14} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="extension-panel">
        <p className="extension-intro">
          记忆按作用域区分（全局 / 项目 / 会话）；笔记是带标签的知识库条目。
          删除会立即落库且不可恢复。
        </p>
        <div className="extension-actions">
          <button
            type="button"
            className="button subtle"
            disabled={loading}
            onClick={() => void loadAll()}
          >
            {loading ? "读取中…" : "刷新"}
          </button>
        </div>
        {notice && (
          <p className="extension-note" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="composer-error" role="alert">
            {error}
          </p>
        )}

        {tab === "memories" && (
          <section className="extension-section">
            <header>
              <h2>长期记忆</h2>
              <span>{memories.length}</span>
            </header>
            {loading && memories.length === 0 ? (
              <p className="muted">正在读取记忆…</p>
            ) : memories.length === 0 ? (
              <div className="extension-empty">
                <Icon name="layers" size={18} />
                <span>还没有记忆（模型在对话中调用 remember 会写入这里）</span>
              </div>
            ) : (
              <div className="extension-list">
                {memories.map((memory) => (
                  <div
                    key={memory.id}
                    className="extension-row skill-draft-row"
                  >
                    <div className="skill-draft-copy">
                      <span className="memory-text">{memory.text}</span>
                      <em>
                        {scopeLabel(memory.scope)} ·{" "}
                        {relativeTime(memory.updatedAt)}
                      </em>
                    </div>
                    <div className="skill-draft-actions">
                      <button
                        type="button"
                        className="button subtle"
                        disabled={busyId !== null}
                        aria-label={"删除记忆 " + memory.id}
                        onClick={() => void removeMemory(memory.id)}
                      >
                        {busyId === memory.id ? "删除中…" : "删除"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === "notes" && (
          <section className="extension-section">
            <header>
              <h2>知识库笔记</h2>
              <span>{notes.length}</span>
            </header>
            {loading && notes.length === 0 ? (
              <p className="muted">正在读取笔记…</p>
            ) : notes.length === 0 ? (
              <div className="extension-empty">
                <Icon name="file" size={18} />
                <span>还没有笔记（模型在对话中调用 note_add 会写入这里）</span>
              </div>
            ) : (
              <div className="extension-list">
                {notes.map((note) => (
                  <div key={note.id} className="extension-row skill-draft-row">
                    <div className="skill-draft-copy">
                      <strong>{note.title}</strong>
                      <span className="note-content">{note.content}</span>
                      <em>
                        {note.category ? note.category + " · " : ""}
                        {note.tags.length > 0
                          ? note.tags.map((tag) => "#" + tag).join(" ") + " · "
                          : ""}
                        {relativeTime(note.updatedAt)}
                      </em>
                    </div>
                    <div className="skill-draft-actions">
                      <button
                        type="button"
                        className="button subtle"
                        disabled={busyId !== null}
                        aria-label={"删除笔记 " + note.title}
                        onClick={() => void removeNote(note)}
                      >
                        {busyId === note.id ? "删除中…" : "删除"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
