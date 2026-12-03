import { createRoot } from "react-dom/client";
import App from "./App.js";
import { initTheme } from "./lib/theme.js";
import "./styles.css";
import "./agent-ui.css";
import "./theme.css";

/* 主题先落到 <html> 再渲染，避免首帧闪一下默认配色。 */
initTheme();

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

createRoot(root).render(<App />);
