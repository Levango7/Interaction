import { createRoot } from "react-dom/client";
import App from "./App.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { initMode } from "./lib/mode.js";
import { initTheme } from "./lib/theme.js";
import "./styles.css";
import "./agent-ui.css";
import "./theme.css";
import "./ui/ui.css";

/* 主题与模式先落到 <html> 再渲染，避免首帧闪一下默认状态。 */
initTheme();
initMode();

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

createRoot(root).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
