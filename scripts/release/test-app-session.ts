/**
 * 测试包端到端共用（需求 0226、0259）：打好的测试包装进临时的「应用程序」目录，直接执行主程序起（窗口不显示、不进程序坞，
 * 带 `--remote-debugging-port`），经 CDP 接上页面；收尾时停掉起过的进程、删掉临时目录。`pnpm test:update-install`、
 * `pnpm test:plugin-package` 都用它，都拿机器锁跑。
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Page } from '@playwright/test';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { shellSocketPathOf } from '@openatelier/host/launcher';
import { removePluginHome } from '@openatelier/testkit/node';
import { describeQueue, holdMachineLock, lockPathFor } from '../lib/machine-lock.ts';

const PAGE_URL_PREFIX = 'openatelier://';
const POLL_MS = 500;
/** 起应用、接上页面、等页面画好最多等这么久。 */
export const STARTUP_TIMEOUT_MS = 90_000;
const FAILED = 1;
const STOP_TIMEOUT_MS = 30_000;
// 起过应用的数据目录：应用、host 是被强行杀掉的，来不及删自己的 host.sock，收尾时替它们删（需求 0262）
const launchedHomes = new Set<string>();

/** 装着的一个测试包：应用在哪、叫什么，用哪个数据目录。 */
export interface InstalledTestApp {
  /** 装着的应用叫什么（按通道）。 */
  readonly appName: string;
  readonly installedApp: string;
  /** host 和 Mac 客户端的数据目录（`OPENATELIER_HOME`）；假的用户主目录在它下面的 `user/`。 */
  readonly home: string;
}

export function step(message: string): void {
  console.log(`\n▶ ${message}`);
}

/** 打一行结果；没过就抛，整趟停下。 */
export function check(isPassed: boolean, item: string): void {
  console.log(`  ${isPassed ? '通过' : '失败'}  ${item}`);
  if (!isPassed) {
    throw new Error(`没过：${item}`);
  }
}

/** ditto 拷包：保住框架里的符号链接和签名。 */
export function copyApp(from: string, to: string): void {
  mkdirSync(join(to, '..'), { recursive: true });
  execFileSync('ditto', [from, to]);
}

/** 每半秒读一次，直到读到的不是 undefined。@throws 到时限还没读到时 */
export async function waitFor<T>(
  what: string,
  read: () => T | undefined,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`${String(timeoutMs)} 毫秒内等不到：${what}`);
    }
    await sleep(POLL_MS);
  }
}

function devToolsPortFile(home: string): string {
  return join(home, 'desktop', 'DevToolsActivePort');
}

/**
 * 直接执行主程序起应用：窗口不显示、不进程序坞（`OPENATELIER_TEST_HIDDEN`），换包脚本也直接执行新包（测试开关），
 * 用户主目录是数据目录下的 `user/`。不等它起好：接页面用 {@link connectAppPage}。
 */
export function launchTestApp(
  app: InstalledTestApp,
  extraEnvironment: Readonly<Record<string, string>>,
): void {
  // 上一次起留下的端口文件不算：等这一次写的
  rmSync(devToolsPortFile(app.home), { force: true });
  launchedHomes.add(app.home);
  const userHome = join(app.home, 'user');
  mkdirSync(userHome, { recursive: true });
  const executable = join(app.installedApp, 'Contents', 'MacOS', app.appName);
  spawn(executable, ['--remote-debugging-port=0'], {
    env: {
      PATH: process.env.PATH,
      HOME: userHome,
      OPENATELIER_HOME: app.home,
      OPENATELIER_TEST_HIDDEN: '1',
      [TEST_HOOK_VARIABLES.launchDirectly]: '1',
      ...extraEnvironment,
    },
    stdio: 'ignore',
    detached: true,
  }).unref();
}

/** Chromium 把调试端口写在用户数据目录的 DevToolsActivePort 第一行。 */
function devToolsPortOf(home: string): number | undefined {
  const file = devToolsPortFile(home);
  if (!existsSync(file)) {
    return undefined;
  }
  const port = Number.parseInt(readFileSync(file, 'utf8').split('\n')[0] ?? '', 10);
  return Number.isSafeInteger(port) && port > 0 ? port : undefined;
}

/** 接上这个数据目录里起的应用的页面，等它启动完（`body[data-ready]`）。 */
export async function connectAppPage(home: string): Promise<Page> {
  const port = await waitFor('调试端口', () => devToolsPortOf(home), STARTUP_TIMEOUT_MS);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(port)}`);
  const page = await waitFor(
    '应用的页面',
    () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((each) => each.url().startsWith(PAGE_URL_PREFIX)),
    STARTUP_TIMEOUT_MS,
  );
  await waitUntilReady(page);
  return page;
}

/** 等页面启动完（`body[data-ready]`）。 */
export async function waitUntilReady(page: Page): Promise<void> {
  // 写成字符串：这些脚本跑在 Node 里，类型检查不带 DOM
  await page.waitForFunction("document.body.dataset.ready === 'true'", undefined, {
    timeout: STARTUP_TIMEOUT_MS,
  });
}

/** 停掉这个场景里起的进程：命令行里带着它的临时目录（随机目录名，认不错）。 */
function processesUnder(root: string): number[] {
  return execFileSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.includes(root))
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((pid) => Number.isSafeInteger(pid) && pid !== process.pid);
}

/**
 * 停掉，并等它们真的退了：没退完就删目录，还在写文件的进程会让删除报 ENOTEMPTY。每一轮都把还在的再杀一遍：
 * 杀的那一下可能正好有进程刚被拉起来（比如 host 起子进程），只杀一轮会漏掉它。
 */
export async function stopProcessesUnder(root: string): Promise<void> {
  await waitFor(
    '进程都退了',
    () => {
      const remaining = processesUnder(root);
      for (const pid of remaining) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // 刚好自己退了
        }
      }
      return remaining.length === 0 ? true : undefined;
    },
    STOP_TIMEOUT_MS,
  );
  removeShellSocketsUnder(root);
}

/**
 * 删掉 `root` 下起过应用的数据目录的 host.sock：它们不在数据目录里，在每个用户一个的共用私有目录里（见 host 的
 * `shellSocketPathOf`），数据目录删了也还在。进程都已经停了，删的是死掉的套接字。
 */
function removeShellSocketsUnder(root: string): void {
  for (const home of launchedHomes) {
    const isUnderRoot = home.startsWith(`${root}${sep}`);
    if (isUnderRoot && existsSync(home)) {
      rmSync(shellSocketPathOf(home), { force: true });
      launchedHomes.delete(home);
    }
  }
}

/** 停掉临时目录下起的进程，再删掉它（测试自己建的，含一次性钥匙和装过的插件仓，不进废纸篓）。 */
export async function discardScratch(root: string): Promise<void> {
  await stopProcessesUnder(root);
  await removePluginHome(root);
}

/** 拿着机器锁跑一趟；没过打出原因、以 1 退出。 */
export async function runWithMachineLock(label: string, run: () => Promise<void>): Promise<void> {
  const release = await holdMachineLock({
    label,
    lockPath: lockPathFor([], process.cwd()),
    onWait: (queue) => console.log(describeQueue(queue)),
  });
  try {
    await run();
  } catch (error) {
    console.error(`\n端到端没过：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = FAILED;
  } finally {
    release();
  }
}
