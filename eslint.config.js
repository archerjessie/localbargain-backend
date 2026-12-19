import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules/', '.aws-sam/', 'dist/', 'coverage/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Size limits; keep in sync with .claude/rules/js-ts-size-limits.md in the workspace root.
  {
    ignores: ['test/**', '**/*.test.*', '**/*.spec.*'],
    rules: { 'max-lines-per-function': ['error', 150], 'max-lines': ['error', 3000] },
  },
  // Plain Node scripts, run without a build step.
  { files: ['**/*.mjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } },
);
