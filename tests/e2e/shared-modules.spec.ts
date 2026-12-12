// 共享模块经 import map 由壳子提供（需求 0237）：页面运行时 import 一个没经过构建的测试模块，它的裸导入只能靠 import map 解析；
// 逐个比它拿到的共享模块跟页面自己的代码拿到的是不是同一份，再把它用 hooks 的组件交给页面的 React 画。测试构建（正式构建的
// 做法）走 Playwright 起的预览服务，开发模式另起一个 Vite 开发服务器
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { APP_SHARED_MODULES, SHARED_MODULES } from '@openatelier/sdk';
import { WITHOUT_SCROLLING } from '@openatelier/testkit/e2e';
import { expect, test, type Page } from '@playwright/test';

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));
// 不在页面产物里的地址：只有 page.route 给它回内容
const PROBE_PATH = '/shared-modules-probe/probe.js';
const DEV_SERVER_TIMEOUT_MS = 60_000;
const DEV_TEST_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 200;

// 测试模块：每个共享模块整个 import 进来交出去，外加一个用 hooks 的组件。它不经过任何构建，裸导入只有 import map 能解析
function probeSource(): string {
  const names = [...SHARED_MODULES, ...APP_SHARED_MODULES];
  return [
    ...names.map((name, index) => `import * as module${index} from ${JSON.stringify(name)};`),
    `export const modules = { ${names.map((name, index) => `${JSON.stringify(name)}: module${index}`).join(', ')} };`,
    'const { createElement, useState } = module0;',
    'export function Counter() {',
    '  const [count, setCount] = useState(0);',
    "  return createElement('button', { 'data-probe-counter': '', onClick: () => setCount(count + 1) }, `count ${count}`);",
    '}',
    '',
  ].join('\n');
}

interface ProbeResult {
  /** 一个导出（函数和对象）都没比到的模块：比了等于没比。 */
  readonly uncompared: readonly string[];
  /** 不是同一个的：`模块名.导出名`。 */
  readonly mismatched: readonly string[];
  /** 页面自己的代码有、测试模块经 import map 拿到的没有的模块。 */
  readonly missingModules: readonly string[];
}

async function probeSharedModules(page: Page): Promise<ProbeResult> {
  await page.route(`**${PROBE_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: probeSource() }),
  );
  return page.evaluate(async (path) => {
    const hook = globalThis.openatelierTest;
    if (hook === undefined) {
      throw new Error('页面上没有测试钩子');
    }
    const probe: unknown = await import(path);
    const fromImportMap: Readonly<Record<string, Readonly<Record<string, unknown>>>> = Reflect.get(
      Object(probe),
      'modules',
    );
    const mismatched: string[] = [];
    const missingModules: string[] = [];
    const uncompared: string[] = [];
    for (const [name, own] of Object.entries(hook.sharedModules)) {
      const loaded = fromImportMap[name];
      if (loaded === undefined) {
        missingModules.push(name);
        continue;
      }
      // 函数和对象这类导出逐个比；ES 模块的 default 不转出（需求 0237「已定的默认」），字符串、数字这类值比了也说明不了是不是同一份
      const ownExports: Readonly<Record<string, unknown>> = Object(own);
      const keys = Object.keys(ownExports).filter((key) => {
        const value = ownExports[key];
        const isReference =
          typeof value === 'function' || (typeof value === 'object' && value !== null);
        return key !== 'default' && isReference;
      });
      if (keys.length === 0) {
        uncompared.push(name);
      }
      mismatched.push(
        ...keys.filter((key) => loaded[key] !== ownExports[key]).map((key) => `${name}.${key}`),
      );
    }
    return { uncompared, mismatched, missingModules };
  }, PROBE_PATH);
}

// 测试模块的组件交给页面自己的 React 画：两份 React 的话 hooks 直接报错，画不出来
async function renderProbeCounter(page: Page): Promise<void> {
  await page.evaluate(async (path) => {
    const hook = globalThis.openatelierTest;
    const probe: unknown = await import(path);
    const react = Object(hook?.sharedModules.react);
    const client = Object(hook?.sharedModules['react-dom/client']);
    const container = document.createElement('div');
    container.dataset.probeRoot = '';
    // 画布占满整页：固定在左上角、放在最上层，不滚画布也点得到
    container.style.cssText = 'position: fixed; top: 0; left: 0; z-index: 2147483647';
    document.body.append(container);
    client.createRoot(container).render(react.createElement(Reflect.get(Object(probe), 'Counter')));
  }, PROBE_PATH);
  const counter = page.locator('[data-probe-counter]');
  await expect(counter).toHaveText('count 0');
  await counter.click(WITHOUT_SCROLLING);
  await expect(counter).toHaveText('count 1');
}

// 生产模式下 react/jsx-dev-runtime 只导出 Fragment（symbol）和空着的 jsxDEV，没有函数和对象可比；开发模式下它照样要比到
const WITHOUT_REFERENCES_IN_PRODUCTION = ['react/jsx-dev-runtime'];

/** @param allowedUncompared 允许一个导出都没比到的模块：这个构建里它本来就没有函数和对象导出 */
async function expectSameSharedModules(
  page: Page,
  allowedUncompared: readonly string[],
): Promise<void> {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const result = await probeSharedModules(page);
  expect(result.missingModules).toEqual([]);
  expect(result.mismatched).toEqual([]);
  expect(result.uncompared).toEqual(allowedUncompared);
  await renderProbeCounter(page);
  expect(consoleErrors).toEqual([]);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string') {
    throw new Error('没拿到空闲端口');
  }
  return address.port;
}

async function waitForServer(url: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + DEV_SERVER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Vite 开发服务器退出了（${child.exitCode}）`);
    }
    const isUp = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (isUp) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(`Vite 开发服务器 ${DEV_SERVER_TIMEOUT_MS} 毫秒没起来`);
}

// 起一个只属于这条用例的开发服务器；停的时候只停它自己这一组进程
async function startDevServer(): Promise<{ url: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const child = spawn(
    'pnpm',
    [
      '--filter',
      '@openatelier/web',
      'exec',
      'vite',
      '--port',
      String(port),
      '--strictPort',
      '--host',
      '127.0.0.1',
    ],
    { cwd: REPOSITORY, detached: true, stdio: 'ignore' },
  );
  const url = `http://127.0.0.1:${port}/`;
  const stop = async (): Promise<void> => {
    if (child.pid === undefined || child.exitCode !== null) {
      return;
    }
    const exited = new Promise((resolve) => child.once('exit', resolve));
    process.kill(-child.pid, 'SIGTERM');
    await exited;
  };
  try {
    await waitForServer(url, child);
  } catch (error) {
    await stop();
    throw error;
  }
  return { url, stop };
}

test('测试构建：运行时 import 的模块经 import map 拿到的共享模块跟页面是同一份，它的 hooks 组件由页面的 React 画得出来', async ({
  page,
}) => {
  await page.goto('/');
  await expectSameSharedModules(page, WITHOUT_REFERENCES_IN_PRODUCTION);
});

test('开发模式（Vite）：运行时 import 的模块经 import map 拿到的共享模块跟页面是同一份，它的 hooks 组件由页面的 React 画得出来', async ({
  page,
}) => {
  test.setTimeout(DEV_TEST_TIMEOUT_MS);
  const devServer = await startDevServer();
  try {
    await page.goto(devServer.url);
    await expectSameSharedModules(page, []);
  } finally {
    await devServer.stop();
  }
});
