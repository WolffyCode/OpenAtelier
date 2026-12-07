import { playwright } from '@vitest/browser-playwright';
import { configDefaults, defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';

const isHeaded = process.env.OPENATELIER_HEADED === '1';

// 前端、模型和两边共用的纯逻辑都在真实的 Chromium 里跑
const BROWSER_TEST_FILES = [
  'packages/{protocol,config,sdk,client-core,ui,workbench,testkit}/src/**/*.test.{ts,tsx}',
  'apps/web/src/**/*.test.{ts,tsx}',
  'plugins/*/src/{client,shared}/**/*.test.{ts,tsx}',
  'tests/fixtures/plugins/*/src/{client,shared}/**/*.test.{ts,tsx}',
];
// testkit 的 Node 半边（假模型接口这类）在浏览器目录下，但只能在 Node 里跑
const NODE_ONLY_TESTKIT_FILES = ['packages/testkit/src/node/**'];
// 存储和编辑锁的浏览器实现（IndexedDB、Web Locks）在 WebKit 里再跑一遍（需求 0004）；整个浏览器项目都
// 加上 WebKit 太重，只加这一个目录
const WEBKIT_TEST_FILES = ['apps/web/src/storage/**/*.test.ts'];
// 组件测试不起整个页面，颜色、字号令牌没人贴；每个浏览器测试文件先贴上默认外观（需求 0103）
const BROWSER_SETUP_FILES = ['packages/testkit/src/default-appearance.ts'];
// 只在 host 进程（Node）里跑的代码，以及仓库脚本
const NODE_TEST_FILES = [
  'packages/host-core/src/**/*.test.ts',
  'apps/{host,cli,desktop}/src/**/*.test.ts',
  // 浏览器端页面的构建检查：跑的是 Node 里的 vite build
  'apps/web/build.test.ts',
  'plugins/*/src/host/**/*.test.ts',
  'packages/testkit/src/node/**/*.test.ts',
  'scripts/**/*.test.ts',
];

// 时限只用来抓真的卡死的用例，不用来卡快慢。vitest 给 Node 项目的默认是 5 秒（浏览器项目是 15 秒），几个 worktree 同时
// 跑门槛时不够：算密码哈希、读大目录、起进程这些纯靠 CPU 的，空闲时半秒，负载 40 时实测 2～6 秒
const NODE_TEST_TIMEOUT_MS = 30_000;

const CORE_PACKAGE_LINE_COVERAGE = 90;
const DEFAULT_LINE_COVERAGE = 70;

function browserProject(
  name: string,
  include: string[],
  browser: 'chromium' | 'webkit',
): TestProjectInlineConfiguration {
  return {
    test: {
      name,
      include,
      exclude: [...configDefaults.exclude, ...NODE_ONLY_TESTKIT_FILES],
      setupFiles: BROWSER_SETUP_FILES,
      browser: {
        enabled: true,
        provider: playwright(),
        headless: !isHeaded,
        instances: [{ browser }],
        screenshotDirectory: 'test-results/vitest-screenshots',
      },
    },
  };
}

export default defineConfig({
  test: {
    // 留在代码里的 .only 会让别的用例被悄悄跳过，直接判失败；只跑一部分用 -t 或文件名过滤
    allowOnly: false,
    projects: [
      browserProject('browser', BROWSER_TEST_FILES, 'chromium'),
      // v8 覆盖率只能从 Chromium 里收，所以收覆盖率的那一轮（pnpm test:coverage）只挑 browser 和 node
      // 两个项目跑；这个项目单独用 pnpm test:webkit 跑，在合并后检查里
      browserProject('browser-webkit', WEBKIT_TEST_FILES, 'webkit'),
      {
        test: {
          name: 'node',
          include: NODE_TEST_FILES,
          environment: 'node',
          testTimeout: NODE_TEST_TIMEOUT_MS,
          hookTimeout: NODE_TEST_TIMEOUT_MS,
        },
      },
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
