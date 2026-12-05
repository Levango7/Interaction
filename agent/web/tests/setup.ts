import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/**
 * React 19 的 act 环境标记：测试里的每一次交互都要在 act 内完成。
 * 少了这个标记，React 会警告「当前测试没有包裹在 act(...)」。
 */
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  cleanup();
});
