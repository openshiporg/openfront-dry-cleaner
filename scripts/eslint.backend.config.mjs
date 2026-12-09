// Lint config for the backend folders (features/keystone, features/integrations,
// features/shared, app/api, scripts, tests). The root eslint.config.mjs loads
// eslint-config-next through FlatCompat, which fails with eslint-config-next 16;
// this file uses the flat exports directly, as Openfront Tutor does.
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["tests/**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off", "@next/next/no-assign-module-variable": "off" } },
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    // Inherited starter code predates these rules; keep them visible as warnings.
    rules: {
      "@typescript-eslint/ban-ts-comment": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-require-imports": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
      "prefer-const": "warn",
    },
  },
  globalIgnores([".next/**", ".keystone/**", "node_modules/**"]),
]);
