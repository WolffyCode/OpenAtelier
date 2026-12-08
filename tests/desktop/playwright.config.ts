import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // 手动验收可能改系统剪贴板，绝不进入自动检查。
  testIgnore: '**/manual/**',
  outputDir: '../../test-results/desktop',
  forbidOnly: true,
  // 一次只开一个应用：每个应用都拉起 host 和内部引擎。按键不再要系统焦点（需求 0069），但并行没验过，先不开
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: '../../test-results/desktop-report', open: 'never' }],
  ],
  use: { trace: 'retain-on-failure' },
});
