/**
 * UI entrypoint. The previous workbench shell lives in the component inventory only
 * as a visual fallback during migration; the user-facing app is the conversation-first
 * shell in ./ui/PrismApp.tsx. All kernel and API contracts remain in ./lib.
 */
export { default } from "./ui/PrismApp.js";
