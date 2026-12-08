import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * 前端测试配置。
 *
 * 与 vite.config.ts 分开：测试不需要 dev server，也不需要 /api 代理；
 * 单独一份可以避免跑测试的时候去抢 5173 端口。
 *
 * 环境用 jsdom：界面组件要在真实的 DOM 里渲染，才能断言到交互结果，
 * 而不是断言到「函数被调用了几次」这种没有射程的替身。
 */
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    restoreMocks: true,
  },
});
