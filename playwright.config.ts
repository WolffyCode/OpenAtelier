import { defineConfig, devices } from '@playwright/test';

const isHeaded = process.env.OPENATELIER_HEADED === '1';
const BASE_E2E_PORT = 4173;
const E2E_PORT_SPAN = 1000;
const HASH_MULTIPLIER = 31;

// 几个 worktree 会同时跑端到端测试：按 worktree 路径算一个固定端口，互不抢占
function portForWorktree(worktreePath: string): number {
  let hash = 0;
  for (const char of worktreePath) {
    hash = (hash * HASH_MULTIPLIER + (char.codePointAt(0) ?? 0)) % E2E_PORT_SPAN;
  }
  return BASE_E2E_PORT + hash;
}

const e2ePort = process.env.OPENATELIER_E2E_PORT ?? String(portForWorktree(process.cwd()));
const baseUrl = `http://127.0.0.1:${e2ePort}`;
const HEADED_SLOW_MO_MS = 300;
const PERFORMANCE_SPECS = '**/performance.spec.ts';
const CHROMIUM = { ...devices['Desktop Chrome'] };
const WEBKIT = { ...devices['Desktop Safari'] };

export default defineConfig({
  testMatch: ['tests/e2e/**/*.spec.ts', 'plugins/*/e2e/**/*.spec.ts'],
  outputDir: 'test-results/e2e',
  // 留在代码里的 .only 会让别的用例被悄悄跳过，直接判失败；只跑一部分用 --grep
  forbidOnly: true,
  // 不自动重试：只有重试才过的测试是测试本身有问题，要修，不要掩盖
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'test-results/e2e-report', open: 'never' }]],
  // 不同系统的字体渲染不一样，截图基线按平台分开存，各自在本机生成和比对
  snapshotPathTemplate:
    '{testFileDir}/__screenshots__/{platform}/{projectName}/{testFileName}/{arg}{ext}',
  use: {
    baseURL: baseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { slowMo: isHeaded ? HEADED_SLOW_MO_MS : 0 },
  },
  // 量帧率的用例要独占机器：跟别的用例并行跑时，几个 worker 的浏览器一起抢 CPU，
  // 空闲基线和拖动时量到的负载不一样，结果跟着别的用例时好时坏。所以等别的用例都跑完，
  // 再一个浏览器一个浏览器地串行跑它。别的用例没过时它不跑（Playwright 的项目依赖就是这样）
  projects: [
    { name: 'chromium', testIgnore: PERFORMANCE_SPECS, use: CHROMIUM },
    { name: 'webkit', testIgnore: PERFORMANCE_SPECS, use: WEBKIT },
    {
      name: 'chromium-performance',
      testMatch: PERFORMANCE_SPECS,
      use: CHROMIUM,
      dependencies: ['chromium', 'webkit'],
    },
    {
      name: 'webkit-performance',
      testMatch: PERFORMANCE_SPECS,
      use: WEBKIT,
      dependencies: ['chromium-performance'],
    },
  ],
  // 有了 host 之后改成每个 worker 起一个真实 host 的夹具；现在先用浏览器端的测试构建（带示例卡片和测试钩子）
  webServer: {
    command: `pnpm --filter @openatelier/web run build:test && pnpm --filter @openatelier/web run preview --host 127.0.0.1 --port ${e2ePort} --strictPort`,
    url: baseUrl,
    // 端口上已经有服务时直接报错，不去测一个不知道是哪份代码起的页面
    reuseExistingServer: false,
  },
});
