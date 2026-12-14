import { defineConfig, devices } from '@playwright/test';
import { UNINSTALLED_PLUGINS_DIRECTORY } from './scripts/lib/uninstalled-plugins.ts';

const isHeaded = process.env.OPENATELIER_HEADED === '1';
const BASE_E2E_PORT = 4173;
const E2E_PORT_SPAN = 1000;
const HASH_MULTIPLIER = 31;

// Chromium 拒绝连的端口（net::ERR_UNSAFE_PORT，出处 Chromium net/base/port_util.cc 的 kRestrictedPorts）里落在上面那一段的
const SIEVE_PORT = 4190;
const SIP_PORT = 5060;
const SIP_TLS_PORT = 5061;
const CHROMIUM_UNSAFE_PORTS: ReadonlySet<number> = new Set([SIEVE_PORT, SIP_PORT, SIP_TLS_PORT]);

// 几个 worktree 会同时跑端到端测试：按 worktree 路径算一个固定端口，互不抢占；算到 Chromium 不让连的就往后挪
function portForWorktree(worktreePath: string): number {
  let hash = 0;
  for (const char of worktreePath) {
    hash = (hash * HASH_MULTIPLIER + (char.codePointAt(0) ?? 0)) % E2E_PORT_SPAN;
  }
  let port = BASE_E2E_PORT + hash;
  while (CHROMIUM_UNSAFE_PORTS.has(port)) {
    port += 1;
  }
  return port;
}

const e2ePort = process.env.OPENATELIER_E2E_PORT ?? String(portForWorktree(process.cwd()));
const baseUrl = `http://127.0.0.1:${e2ePort}`;
const HEADED_SLOW_MO_MS = 300;
// 端到端同时跑几个 worker（需求 0156）：每个 worker 还要起一个 host 和一个浏览器，默认的核数一半（10 核机器上 5 个）
// 跟别的测试叠在一起时把整机打满；写在配置里，pnpm test:e2e、门禁里的都照这个来
const E2E_WORKERS = 3;

/** 量帧率的用例：不进合并检查，用 `pnpm test:perf` 在机器空闲时单独跑（docs/testing.md「性能测试」）。 */
export const PERFORMANCE_SPECS = '**/performance.spec.ts';
// 卸载了的插件（需求 0253）不跑：testMatch 按路径后段匹配，它们里面的 tests/e2e/ 也会被认成用例
export const UNINSTALLED_PLUGINS = `**/${UNINSTALLED_PLUGINS_DIRECTORY}**`;

export default defineConfig({
  testMatch: ['tests/e2e/**/*.spec.ts', 'plugins/*/e2e/**/*.spec.ts'],
  testIgnore: [PERFORMANCE_SPECS, UNINSTALLED_PLUGINS],
  // 整次运行开头打一次界面系统插件的包，每台测试 host 都放进它们（需求 0266）
  globalSetup: './tests/e2e/global-setup.ts',
  outputDir: 'test-results/e2e',
  // 留在代码里的 .only 会让别的用例被悄悄跳过，直接判失败；只跑一部分用 --grep
  forbidOnly: true,
  workers: E2E_WORKERS,
  // 不自动重试：只有重试才过的测试是测试本身有问题，要修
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
  // 只支持 Chromium（docs/decisions/0004-chromium-only.md）
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // 页面是浏览器端的测试构建（带契约夹具和测试钩子），每条用例连自己的测试 host（@openatelier/testkit/e2e 的 test，需求 0266）
  webServer: {
    command: `pnpm --filter @openatelier/web run build:test && pnpm --filter @openatelier/web run preview --host 127.0.0.1 --port ${e2ePort} --strictPort`,
    url: baseUrl,
    // 端口上已经有服务时直接报错，不去测一个不知道是哪份代码起的页面
    reuseExistingServer: false,
  },
});
