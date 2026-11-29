import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'fixtures/', 'test-results/', 'playwright-report/', '.rvdder/', 'bench/results/'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ['eslint.config.js'] } },
    },
  },
  {
    // Playwright requires fixture destructuring, even when a test uses no fixtures.
    files: ['tests/**'],
    rules: { 'no-empty-pattern': 'off' },
  },
  {
    files: ['eslint.config.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // The benchmark scripts run directly with Node, outside the TypeScript project.
    files: ['bench/**'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { clearTimeout: 'readonly', console: 'readonly', process: 'readonly', setTimeout: 'readonly' } },
  },
);
