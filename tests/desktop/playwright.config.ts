import { defineConfig } from '@playwright/test';
import { PENDING_GLOBS } from '../../scripts/lib/pending-plugins.ts';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // 手动验收可能改系统剪贴板，绝不进入自动检查；待改造名单里的插件和依赖它们的用例不跑（需求 0242）
  testIgnore: ['**/manual/**', ...PENDING_GLOBS],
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
