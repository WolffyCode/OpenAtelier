import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: '../../test-results/desktop',
  forbidOnly: true,
  // 一次只开一个应用：最前面的应用、窗口焦点、全屏都是整台机器共享的，几个应用同时开会互相抢（需求 0025 的全屏用例）
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: '../../test-results/desktop-report', open: 'never' }],
  ],
  use: { trace: 'retain-on-failure' },
});
