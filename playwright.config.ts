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
// 端到端同时跑几个 worker（需求 0156）：每个 worker 还要起一个 host 和一个浏览器，默认的核数一半（10 核机器上 5 个）
// 跟别的测试叠在一起时把整机打满；写在配置里，pnpm test:e2e、门禁里的都照这个来
const E2E_WORKERS = 3;

/** 量帧率的用例：不进合并检查，用 `pnpm test:perf` 在机器空闲时单独跑（docs/testing.md「性能测试」）。 */
export const PERFORMANCE_SPECS = '**/performance.spec.ts';

export default defineConfig({
  testMatch: ['tests/e2e/**/*.spec.ts', 'plugins/*/e2e/**/*.spec.ts'],
  testIgnore: PERFORMANCE_SPECS,
  outputDir: 'test-results/e2e',
  // 留在代码里的 .only 会让别的用例被悄悄跳过，直接判失败；只跑一部分用 --grep
  forbidOnly: true,
  workers: E2E_WORKERS,
  // 不自动重试：只有重试才过的测试是测试本身有问题，要修。
  // 唯一的例外是 WebKit 在负载尖峰时整段不把鼠标输入送进页面，由 scripts/e2e.ts 单独重跑那一条，不要掩盖
  retries: 0,
  // stall 这个报告器记下「页面整段没收到鼠标输入」而挂的用例，scripts/e2e.ts 据此只重跑这一种；
  // pointer-shift 把同步鼠标因为窗口被挪而重做一步的标注打到输出里（需求 0230），用例过了也看得到
  reporter: [
    ['list'],
    ['html', { outputFolder: 'test-results/e2e-report', open: 'never' }],
    ['./scripts/e2e-stall-reporter.ts'],
    ['./scripts/e2e-pointer-shift-reporter.ts'],
  ],
  // 不同系统的字体渲染不一样，截图基线按平台分开存，各自在本机生成和比对
  snapshotPathTemplate:
    '{testFileDir}/__screenshots__/{platform}/{projectName}/{testFileName}/{arg}{ext}',
  use: {
    baseURL: baseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { slowMo: isHeaded ? HEADED_SLOW_MO_MS : 0 },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  // 有了 host 之后改成每个 worker 起一个真实 host 的夹具；现在先用浏览器端的测试构建（带契约夹具和测试钩子）
  webServer: {
    command: `pnpm --filter @openatelier/web run build:test && pnpm --filter @openatelier/web run preview --host 127.0.0.1 --port ${e2ePort} --strictPort`,
    url: baseUrl,
    // 端口上已经有服务时直接报错，不去测一个不知道是哪份代码起的页面
    reuseExistingServer: false,
  },
});
