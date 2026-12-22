import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Hexagonal dependency rule; keep in sync with .claude/rules/hexagonal-architecture.md.
// Patterns match the import string, not the resolved path, so "leaves the folder" depends on file depth.
const lambdaTypes = {
  group: ['aws-lambda'],
  message: 'HTTP types (aws-lambda) belong in src/adapters/inbound/http/; pass plain values into the core instead.',
};
const domainPatterns = (leave) => [
  { regex: leave, message: 'Domain code imports only from src/domain/; move the shared code into src/domain/ or define a port in src/application/ports/.' },
  { group: ['@aws-sdk/*'], message: 'Domain code must not use the AWS SDK; define a port in src/application/ports/ and implement it in src/adapters/outbound/.' },
  lambdaTypes,
  { group: ['zod'], message: 'Domain code must not use zod; parse requests in src/adapters/inbound/http/ and pass typed values in.' },
];
const restrictImports = (files, patterns) => ({ files, rules: { 'no-restricted-imports': ['error', { patterns }] } });

export default tseslint.config(
  { ignores: ['node_modules/', '.aws-sam/', 'dist/', 'coverage/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Size limits; keep in sync with .claude/rules/js-ts-size-limits.md in the workspace root.
  {
    ignores: ['test/**', '**/*.test.*', '**/*.spec.*'],
    rules: { 'max-lines-per-function': ['error', 150], 'max-lines': ['error', 3000] },
  },
  // shortcut: files two folders below src/domain/ get a false positive for '../../'; add a deeper block when one exists.
  restrictImports(['src/domain/**'], domainPatterns('^\\.\\./\\.\\./')),
  restrictImports(['src/domain/*'], domainPatterns('^\\.\\./')),
  restrictImports(['src/application/**'], [
    {
      regex: '^(\\.\\./)+(adapters|main)(/|$)',
      message: 'Use cases must not import adapters or main; define a port in src/application/ports/ and let src/main/ pass the adapter in.',
    },
    { group: ['@aws-sdk/*'], message: 'Use cases must not use the AWS SDK; define a port in src/application/ports/ and implement it in src/adapters/outbound/.' },
    lambdaTypes,
  ]),
  {
    files: ['src/domain/**', 'src/application/**'],
    rules: {
      'no-restricted-properties': ['error', { object: 'process', property: 'env', message: 'Read process.env in src/main/ and pass the values in.' }],
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.name='isLocalMode']", message: 'Do not branch on isLocalMode() in the core; pick the adapter in src/main/ instead.' },
      ],
    },
  },
  restrictImports(['src/adapters/inbound/**'], [
    {
      regex: '^(\\.\\./)+((adapters/)?outbound|main)(/|$)',
      message: 'Inbound adapters must not import outbound adapters or main; call a use case in src/application/ and let src/main/ wire the adapters.',
    },
    { group: ['@aws-sdk/*'], message: 'Inbound adapters must not use the AWS SDK; call a use case in src/application/ and implement the port in src/adapters/outbound/.' },
  ]),
  // shortcut: '../x' is treated as another adapter folder, which assumes files sit directly in outbound/<adapter>/; widen if an adapter gets subfolders.
  restrictImports(['src/adapters/outbound/**'], [
    {
      regex: '^(\\.\\./[^.]|(\\.\\./)+(adapters/)?outbound/)',
      message: 'An outbound adapter must not import another outbound adapter; move the shared code into src/domain/ or let src/main/ pass it in.',
    },
    {
      regex: '^(\\.\\./)+((adapters/)?inbound|main)(/|$)',
      message: 'Outbound adapters must not import inbound adapters or main; implement a port from src/application/ports/ and let src/main/ wire it.',
    },
  ]),
  restrictImports(['src/main/**'], [
    { group: ['@aws-sdk/*'], message: 'src/main/ must not use the AWS SDK directly; build the client in src/adapters/outbound/ and import that factory.' },
  ]),
  // Plain Node scripts, run without a build step.
  { files: ['**/*.mjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } },
);
