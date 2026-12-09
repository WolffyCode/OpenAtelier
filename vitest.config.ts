import { playwright } from '@vitest/browser-playwright';
import { configDefaults, defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';
import type { BrowserCommand } from 'vitest/node';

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
// 组件测试不起整个页面，颜色、字号令牌没人贴；每个浏览器测试文件先贴上默认外观（需求 0103）。开跑前先等测试进程
// 认出这个文件自己的 iframe（需求 0121，见 own-frame.ts）
const BROWSER_SETUP_FILES = [
  'packages/testkit/src/own-frame.ts',
  'packages/testkit/src/default-appearance.ts',
];
// Vitest 编排页给测试 iframe 起的名字，它的 Playwright 提供方按这个名字找 iframe
const TEST_FRAME_NAME = 'vitest-iframe';
// 每来回一次浏览器都把排在前面的 frame 事件处理完，正常一次就认出来；这么多次还认不出就是 Vitest 改了做法
const MAX_FRAME_SYNC_ROUNDS = 100;

/**
 * 等测试进程里的 Playwright 认出当前测试文件的 iframe：跟浏览器来回一次（发给浏览器的请求，回复之前浏览器发出的事件
 * 都先到），直到按名字找到的那个 iframe 就是这个文件的。
 */
const waitForOwnFrame: BrowserCommand = async ({ page, testPath }) => {
  // 认 iframe 靠地址里带着测试文件的路径；没有路径就无从认起，空串又会跟谁都对上
  if (testPath === undefined || testPath === '') {
    throw new Error('waitForOwnFrame 只能在测试文件里调：不知道是哪个文件，认不出它的 iframe');
  }
  const ownPath = encodeURIComponent(testPath);
  for (let round = 0; round < MAX_FRAME_SYNC_ROUNDS; round += 1) {
    if (page.frame(TEST_FRAME_NAME)?.url().includes(ownPath) === true) {
      return;
    }
    await page.evaluate(() => undefined);
  }
  throw new Error(`测试进程一直没认出 ${testPath} 的 iframe`);
};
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

// 单测最多同时跑几个文件（需求 0156）。默认是核数减一（10 核机器上 9 个），实测整套平均只用到 5 核出头，几套叠在一起时
// 能把整机负载推到 40～55；写在这里，pnpm test、门禁里的、直接 vitest run 的都照这个来。这个数是每个池子各自的上限
// （两个浏览器项目共用一个池子，Node 项目另一个），所以 Node 项目排在浏览器项目后面跑，同时最多还是这么多
const MAX_UNIT_TEST_WORKERS = 4;
// 浏览器项目在第 0 组，Node 项目排在它们后面
const NODE_GROUP_ORDER = 1;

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
        commands: { waitForOwnFrame },
        screenshotDirectory: 'test-results/vitest-screenshots',
      },
    },
  };
}

export default defineConfig({
  test: {
    // 留在代码里的 .only 会让别的用例被悄悄跳过，直接判失败；只跑一部分用 -t 或文件名过滤
    allowOnly: false,
    maxWorkers: MAX_UNIT_TEST_WORKERS,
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
          // Node 的进程池和浏览器的各按 maxWorkers 算，同一组里一起跑就是两倍；排到浏览器那组跑完以后
          sequence: { groupOrder: NODE_GROUP_ORDER },
          testTimeout: NODE_TEST_TIMEOUT_MS,
          hookTimeout: NODE_TEST_TIMEOUT_MS,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/*/src/**', 'plugins/*/src/**'],
      // 入口文件只在真正启动页面和应用时执行，由端到端测试和 Mac 客户端测试覆盖；testkit 给端到端用的帮手只在端到端里跑
      exclude: ['**/*.test.{ts,tsx}', 'apps/*/src/main.{ts,tsx}', 'packages/testkit/src/e2e/**'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: DEFAULT_LINE_COVERAGE,
        'packages/{protocol,config,sdk,client-core}/src/**': { lines: CORE_PACKAGE_LINE_COVERAGE },
      },
    },
  },
});
