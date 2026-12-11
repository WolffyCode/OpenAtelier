import { defineConfig } from '@playwright/test';
import e2eConfig, { PERFORMANCE_SPECS } from './playwright.config.ts';
import { PENDING_GLOBS } from './scripts/lib/pending-plugins.ts';

// 量帧率要独占机器：跟别的用例并行跑时，几个浏览器一起抢 CPU，
// 空闲基线和拖动时量到的负载不一样，结果跟着别的进程时好时坏。所以只跑性能用例，一次一个；
// 它也不进合并检查，合到 beta 之前在机器空闲时跑（docs/testing.md「性能测试」）
export default defineConfig({
  ...e2eConfig,
  testMatch: PERFORMANCE_SPECS,
  // 待改造名单里的插件和依赖它们的用例不跑（需求 0242）
  testIgnore: [...PENDING_GLOBS],
  workers: 1,
  outputDir: 'test-results/perf',
  reporter: [['list'], ['html', { outputFolder: 'test-results/perf-report', open: 'never' }]],
});
