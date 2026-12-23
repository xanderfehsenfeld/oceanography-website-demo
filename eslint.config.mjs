// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import eslint from "@eslint/js"
import tsParser from "@typescript-eslint/parser"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"
import { defineConfig } from "eslint/config"
import tseslint from "typescript-eslint"

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  eslint.configs.recommended,
  tseslint.configs.recommended,
  tseslint.configs.stylistic,
  {
    files: ["**/*.{ts,tsx,js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      parser: tsParser,
      parserOptions: {
        ecmaFeatures: {
          ecmaVersion: "latest",
          jsx: true,
        },
        projectService: true,
      },
      sourceType: "module",
    },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
    },
  },
  {
    // React Compiler skips a whole component that suppresses one of its rules
    files: ["**/*.{ts,tsx,js,jsx}"],
    rules: { "react-hooks/rule-suppression": "error" },
  },
  {
    // Generated or third-party code; all of it is git-ignored
    ignores: [
      ".next/",
      "build/",
      "out/",
      "next-env.d.ts",
      "backend/.venv/",
      "public/models/",
    ],
  },
  ...storybook.configs["flat/recommended"]
])

export default eslintConfig
