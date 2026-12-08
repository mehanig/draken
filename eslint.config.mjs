import tseslint from 'typescript-eslint';

// Only rules the compiler cannot check. Formatting and style are not linted.
const settingsOnlyInConfig = {
  selector: "MemberExpression[object.object.name='process'][object.property.name='env'][computed=false]:not([property.name=/^(PATH|LANG|SYSTEMROOT|SystemRoot)$/])",
  message: 'Read settings through src/config.ts. Add the variable there with its default; do not read process.env here.',
};
const noCastToAny = {
  selector: 'TSAsExpression > TSAnyKeyword',
  message: 'Name the columns or fields you read instead of casting to any. Row shapes live in src/db/rows.ts.',
};
const failuresThroughLog = {
  selector: "CallExpression[callee.object.name='console'][callee.property.name='error']",
  message: 'Report a failure with logFailure from src/log.ts, so it also reaches errors.jsonl. console.error is for start-up and command-line messages in server.ts and cli.ts.',
};
/** Files that read databases written by earlier releases; their untyped casts are left as they are. */
const oldFormats = ['src/db/pointer-migration.ts', 'src/db/snapshot-pointers.ts', 'src/db/agent-migration.ts', 'src/memory/storage.ts', 'src/voice/legacy-history.ts'];

export default tseslint.config({ ignores: ['.test-artifacts/'] }, {
  files: ['src/**/*.ts', 'client/src/**/*.{ts,tsx}'],
  languageOptions: { parser: tseslint.parser, parserOptions: { projectService: true } },
  plugins: { '@typescript-eslint': tseslint.plugin },
  linterOptions: { reportUnusedDisableDirectives: 'error' },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/switch-exhaustiveness-check': 'error',
    'no-empty': 'error',
    '@typescript-eslint/no-explicit-any': 'warn',
    'no-restricted-syntax': ['error', settingsOnlyInConfig, noCastToAny, failuresThroughLog],
  },
}, {
  files: ['src/config.ts'],
  rules: { 'no-restricted-syntax': ['error', noCastToAny, failuresThroughLog] },
}, {
  files: oldFormats,
  rules: { 'no-restricted-syntax': ['error', settingsOnlyInConfig, failuresThroughLog] },
}, {
  files: ['src/log.ts', 'src/server.ts', 'src/cli.ts'],
  rules: { 'no-restricted-syntax': ['error', settingsOnlyInConfig, noCastToAny] },
}, {
  // The browser bundle may take types from the server, and values only from its types files, which hold no
  // server code. Any other value import would pull server code (database, file system) into the browser.
  files: ['client/src/**/*.{ts,tsx}'],
  rules: {
    // The browser has no errors.jsonl; its console is the only place to report.
    'no-restricted-syntax': ['error', noCastToAny],
    '@typescript-eslint/no-restricted-imports': ['error', { patterns: [{
      regex: '/src/(?!(.+/)?(types|workspace-types)$)', allowTypeImports: true,
      message: 'Import server code into the client with `import type`. Values may come only from a server types file.',
    }] }],
  },
});
