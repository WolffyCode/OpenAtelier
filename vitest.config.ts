import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const isHeaded = process.env.OPENATELIER_HEADED === '1';

// 前端、模型和两边共用的纯逻辑都在真实的 Chromium 里跑
const BROWSER_TEST_FILES = [
  'packages/{protocol,config,sdk,client-core,ui,workbench,testkit}/src/**/*.test.{ts,tsx}',
  'apps/web/src/**/*.test.{ts,tsx}',
  'plugins/*/src/{client,shared}/**/*.test.{ts,tsx}',
  'tests/fixtures/plugins/*/src/{client,shared}/**/*.test.{ts,tsx}',
];
// 只在 host 进程（Node）里跑的代码，以及仓库脚本
const NODE_TEST_FILES = [
  'packages/host-core/src/**/*.test.ts',
  'apps/{host,cli,desktop}/src/**/*.test.ts',
  // 浏览器端页面的构建检查：跑的是 Node 里的 vite build
  'apps/web/build.test.ts',
  'plugins/*/src/host/**/*.test.ts',
  'scripts/**/*.test.ts',
];

const CORE_PACKAGE_LINE_COVERAGE = 90;
const DEFAULT_LINE_COVERAGE = 70;

export default defineConfig({
  test: {
    // 留在代码里的 .only 会让别的用例被悄悄跳过，直接判失败；只跑一部分用 -t 或文件名过滤
    allowOnly: false,
    projects: [
      {
        test: {
          name: 'browser',
          include: BROWSER_TEST_FILES,
          browser: {
            enabled: true,
            provider: playwright(),
            headless: !isHeaded,
            instances: [{ browser: 'chromium' }],
            screenshotDirectory: 'test-results/vitest-screenshots',
          },
        },
      },
      { test: { name: 'node', include: NODE_TEST_FILES, environment: 'node' } },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/*/src/**', 'plugins/*/src/**'],
      // 入口文件只在真正启动页面和应用时执行，由端到端测试和 Mac 客户端测试覆盖
      exclude: ['**/*.test.{ts,tsx}', 'apps/*/src/main.{ts,tsx}'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: DEFAULT_LINE_COVERAGE,
        'packages/{protocol,config,sdk,client-core}/src/**': { lines: CORE_PACKAGE_LINE_COVERAGE },
      },
    },
  },
});
