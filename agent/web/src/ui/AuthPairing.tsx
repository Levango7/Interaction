import { useState, type FormEvent } from "react";
import { BrandMark } from "../components/BrandMark.js";

export interface AuthPairingProps {
  error: string | null;
  onSubmit: (token: string) => void;
}

/**
 * 浏览器端 AGENT_AUTH_TOKEN 配对页。令牌只通过 props 回调交给 API 客户端
 * 的内存变量，不写 localStorage / sessionStorage / URL。
 */
export function AuthPairing({ error, onSubmit }: AuthPairingProps) {
  const [token, setToken] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (!value) return;
    setToken("");
    onSubmit(value);
  };

  return (
    <main className="pr-auth-pairing">
      <section className="pr-auth-card" aria-labelledby="pr-auth-title">
        <span className="pr-auth-logo">
          <BrandMark size={40} />
        </span>
        <h1 id="pr-auth-title">需要配对令牌</h1>
        <p>
          这个 Prism 内核启用了访问令牌保护。请粘贴启动内核时设置的
          <code>AGENT_AUTH_TOKEN</code>。
        </p>
        {error && (
          <p className="pr-auth-error" role="alert">
            {error}
          </p>
        )}
        <form onSubmit={submit}>
          <input
            type="password"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            aria-label="访问令牌"
            placeholder="AGENT_AUTH_TOKEN"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            type="submit"
            className="pr-button pr-button-primary"
            disabled={!token.trim()}
          >
            连接
          </button>
        </form>
        <p className="pr-auth-hint">
          令牌只保存在当前页面内存中，不会写入浏览器存储或 URL；刷新页面后需要重新输入。
        </p>
      </section>
    </main>
  );
}
