import tseslint from 'typescript-eslint';

// Only rules the compiler cannot check. Formatting and style are not linted.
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
  },
});
