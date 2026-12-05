/**
 * agent/（Prism 内核 + 界面）的 ESLint flat config。
 *
 * 与仓库根的 .eslintrc.cjs **完全隔离**：那套规则属于旧产品线
 * （src/、agent-workbench.html、electron/），这里只管 Prism 这条线，
 * 两者互不影响。
 *
 * 分级原则：
 *   - 「会抓真 bug」的规则（未定义变量、Hook 调用位置、死代码引用等）→ error
 *   - 「风格/偏好」类规则 → warn，避免把既有界面代码变成阻塞项
 *   - G1（D1/D2/D3 拍板）之前不动既有产品源码，所以存量命中只能降级留账，不能顺手改
 * 既有告警是真实存在的欠账：README 里如实登记，不假装干净。
 */
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * JS / TS 通用的一档规则：会咬人的留 error，其余降级成看得见的欠账。
 */
const sharedRules = {
  // any 不是错误，是需要被看见的欠账。
  "@typescript-eslint/no-explicit-any": "warn",

  // 未使用的变量/导入是欠账，不是阻塞项。存量命中见下方注释。
  "@typescript-eslint/no-unused-vars": [
    "warn",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
    },
  ],

  // 中文正文里的 U+3000（全角空格）与 U+2003（中文破折号两侧的间距）都是
  // 正常排版，不是脏字符——ESLint 默认会盯注释，所以这里逐项跳过。
  "no-irregular-whitespace": [
    "error",
    {
      skipStrings: true,
      skipTemplates: true,
      skipComments: true,
      skipRegExps: true,
    },
  ],

  // 存量命中留账（G1 拍板前不改既有文件）：
  //   no-useless-assignment：agent/server/src/index.ts（decoded）、
  //                          agent/web/src/components/ToolCard.tsx（parsed）
  //   prefer-const：          agent/server/src/index.ts（heartbeat）
  // 两条都是「写法」而非「行为」，先降为 warning，UI 线/内核线各自开批时清账。
  "no-useless-assignment": "warn",
  "prefer-const": "warn",
};

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/coverage/**", "**/node_modules/**"],
  },
  {
    files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // JS 侧（脚本、构建工具）同样吃上面那档规则。
    files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
    rules: sharedRules,
  },
  {
    files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node, ...globals.browser },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...sharedRules,
      // React Hooks 规则只取两条经典款：调用位置（真错）与依赖表（提醒）。
      // eslint-plugin-react-hooks v7 新增的编译器系规则（static-components /
      // immutability / purity 等）对存量界面代码噪声很大，单独开批再评估。
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",

      // TypeScript 自己会检查未定义标识符，ESLint 的 no-undef 对 TS 是误报源。
      "no-undef": "off",
      // 基座的 no-unused-vars 不理解 TS 的类型用法，交给 TS 版规则。
      "no-unused-vars": "off",
    },
  },
);
