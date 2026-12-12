// Flat config with no plugins, so `npm run lint` works with eslint alone.
const browser = Object.fromEntries(
  [
    "window", "document", "navigator", "location", "localStorage", "sessionStorage", "screen", "performance",
    "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "setTimeout", "clearTimeout",
    "setInterval", "clearInterval", "fetch", "Blob", "URL", "URLSearchParams", "Headers", "Request", "Response",
    "IntersectionObserver", "ResizeObserver", "matchMedia", "getSelection", "innerWidth", "innerHeight",
    "devicePixelRatio", "scrollY", "scrollX", "addEventListener", "removeEventListener", "crypto", "Intl",
    "Node", "HTMLElement", "Image", "AudioContext", "confirm", "alert", "console", "TextEncoder", "TextDecoder",
    "AbortSignal", "structuredClone", "queueMicrotask", "CustomEvent", "Event", "MutationObserver", "Path2D",
    "getComputedStyle", "history", "scrollTo", "open", "close", "atob", "btoa", "FormData",
  ].map((g) => [g, "readonly"])
);
const node = Object.fromEntries(
  ["process", "Buffer", "console", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "fetch", "URL",
    "URLSearchParams", "Headers", "Request", "Response", "TextEncoder", "TextDecoder", "AbortSignal", "crypto",
    "Intl", "Blob", "structuredClone", "queueMicrotask"].map((g) => [g, "readonly"])
);

const rules = {
  "no-undef": "error",
  "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
  "no-redeclare": "error",
  "no-dupe-keys": "error",
  "no-unreachable": "error",
  "no-constant-condition": ["error", { checkLoops: false }],
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-control-regex": "error",
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-new-func": "error",
  eqeqeq: ["error", "smart"],
};

export default [
  { ignores: ["node_modules/**", ".vercel/**"] },
  {
    files: ["assets/**/*.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: browser },
    rules,
  },
  {
    files: ["assets/js/theme-init.js"],
    languageOptions: { sourceType: "script" },
  },
  {
    files: ["api/**/*.js", "scripts/**/*.mjs", "tests/**/*.mjs", "eslint.config.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: node },
    rules,
  },
];
