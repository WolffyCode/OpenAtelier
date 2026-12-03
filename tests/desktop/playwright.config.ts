import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: '../../test-results/desktop',
  forbidOnly: true,
  reporter: [
    ['list'],
    ['html', { outputFolder: '../../test-results/desktop-report', open: 'never' }],
  ],
  use: { trace: 'retain-on-failure' },
});
