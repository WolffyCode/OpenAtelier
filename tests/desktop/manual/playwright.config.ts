import { defineConfig } from '@playwright/test';
import desktopConfig from '../playwright.config.ts';

// 只在维护者显式运行此配置时执行；不经 test:desktop 或合并门禁。
export default defineConfig({
  ...desktopConfig,
  testDir: '.',
  testIgnore: [],
  outputDir: '../../../test-results/desktop-manual',
});
