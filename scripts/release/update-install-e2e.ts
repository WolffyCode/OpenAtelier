/**
 * `pnpm test:update-install`：软件更新「装」这一半的无窗口端到端（需求 0226，设计第 13.2 节）。慢（要打两个包），
 * 不进门禁，改到换包、起好判定、打包时手动跑，结果记进需求文档的验收记录。
 *
 * - 现生成一套一次性的钥匙（自签名证书，不进仓库、不进钥匙串），`package:app --test` 打 0.0.1、0.0.2 两个测试包，
 *   用 rcodesign 照正式流程签，DR 写这张证书；
 * - 应用装在这里自己建的临时「应用程序」目录，数据目录也是临时的，不碰真的「应用程序」和任何真实数据；
 * - 应用直接执行主程序起（窗口不显示、不进程序坞），带 `--remote-debugging-port`，经 CDP 在页面里调
 *   `openatelierAppUpdate.install`，跟用户点按钮走的是同一条路；换包脚本也直接执行新包的主程序（测试开关）。
 *
 * 三个场景：另一张证书签的包被拒；换上新版、新版报起好；新版不报起好，90 秒后自动换回旧版并打开（起不来自动退回的验收）。
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Page } from '@playwright/test';
import { appUpdatePaths } from '@openatelier/host-core/app-update-install';
import { appInstallResultSchema, type AppInstallResult } from '@openatelier/protocol';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { holdMachineLock, describeQueue, lockPathFor } from '../lib/machine-lock.ts';
import { signApp } from './sign-app.ts';
import {
  formatSigningConfig,
  generateSigningKeys,
  SIGNING_CONFIG_FILE,
  SIGNING_SECRETS,
} from './signing-keys.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
const OLD_VERSION = '0.0.1-alpha';
const NEW_VERSION = '0.0.2-alpha';
const APP_NAME = 'OpenAtelier Alpha';
const P12_FILE = 'signing.p12';
const P12_PASSWORD_FILE = 'p12-password.txt';
const PAGE_URL_PREFIX = 'openatelier://';
const POLL_MS = 500;
const STARTUP_TIMEOUT_MS = 90_000;
/** 换包脚本等起好最多 90 秒，再加上旧版退出、新版起来、退回的时间。 */
const SWAP_TIMEOUT_MS = 240_000;
const FAILED = 1;
const PRIVATE_FILE_MODE = 0o600;
const STOP_TIMEOUT_MS = 30_000;
/** 删临时目录时遇到 ENOTEMPTY（刚停的进程还在落盘）重试几次。 */
const REMOVE_RETRIES = 5;
const REMOVE_RETRY_DELAY_MS = 500;
const MILLISECONDS_PER_SECOND = 1000;

/** 一套一次性钥匙落到临时目录里的样子：签名配置（公开）、p12 和口令（权限 600，跑完随临时目录删掉）。 */
interface Keys {
  readonly signingConfig: string;
  readonly p12File: string;
  readonly p12PasswordFile: string;
  readonly certificateSha1: string;
}

function step(message: string): void {
  console.log(`\n▶ ${message}`);
}

function check(isPassed: boolean, item: string): void {
  console.log(`  ${isPassed ? '通过' : '失败'}  ${item}`);
  if (!isPassed) {
    throw new Error(`没过：${item}`);
  }
}

/** 现生成一套钥匙（不进仓库、不进钥匙串、不碰 GitHub），写进临时目录给 package:app 和 signApp 用。 */
function makeKeys(root: string, name: string): Keys {
  const directory = join(root, name);
  mkdirSync(directory);
  const keys = generateSigningKeys();
  const signingConfig = join(directory, SIGNING_CONFIG_FILE);
  const p12File = join(directory, P12_FILE);
  const p12PasswordFile = join(directory, P12_PASSWORD_FILE);
  writeFileSync(signingConfig, formatSigningConfig(keys.config));
  writeFileSync(p12File, Buffer.from(keys.secrets[SIGNING_SECRETS.p12], 'base64'), {
    mode: PRIVATE_FILE_MODE,
  });
  writeFileSync(p12PasswordFile, keys.secrets[SIGNING_SECRETS.p12Password], {
    mode: PRIVATE_FILE_MODE,
  });
  return { signingConfig, p12File, p12PasswordFile, certificateSha1: keys.config.certificateSha1 };
}

function packageTestApp(keys: Keys, version: string, out: string): string {
  execFileSync(
    'pnpm',
    [
      'package:app',
      '--test',
      '--version',
      version,
      '--signing-config',
      keys.signingConfig,
      '--p12',
      keys.p12File,
      '--p12-password-file',
      keys.p12PasswordFile,
      '--out',
      out,
      '--skip-smoke',
    ],
    { cwd: REPOSITORY, stdio: 'inherit' },
  );
  const appPath = join(out, 'staging', 'builder', 'mac-arm64', `${APP_NAME}.app`);
  if (!existsSync(appPath)) {
    throw new Error(`打好的包不在 ${appPath}`);
  }
  return appPath;
}

/** ditto 拷包：保住框架里的符号链接和签名。 */
function copyApp(from: string, to: string): void {
  mkdirSync(join(to, '..'), { recursive: true });
  execFileSync('ditto', [from, to]);
}

function versionOf(appPath: string): string {
  return execFileSync(
    'plutil',
    [
      '-extract',
      'CFBundleShortVersionString',
      'raw',
      '-o',
      '-',
      join(appPath, 'Contents', 'Info.plist'),
    ],
    { encoding: 'utf8' },
  ).trim();
}

/** 一个场景的临时世界：自己的「应用程序」目录、host 数据目录、假的用户主目录。 */
interface World {
  readonly root: string;
  readonly installedApp: string;
  readonly home: string;
  readonly paths: ReturnType<typeof appUpdatePaths>;
  readonly updateLog: string;
}

function makeWorld(root: string, name: string, oldApp: string): World {
  const worldRoot = join(root, name);
  const installedApp = join(worldRoot, 'Applications', `${APP_NAME}.app`);
  copyApp(oldApp, installedApp);
  const home = join(worldRoot, 'home');
  mkdirSync(join(home, 'user'), { recursive: true });
  return {
    root: worldRoot,
    installedApp,
    home,
    paths: appUpdatePaths(home),
    updateLog: join(home, 'desktop', 'logs', 'update.log'),
  };
}

function devToolsPortFile(world: World): string {
  return join(world.home, 'desktop', 'DevToolsActivePort');
}

function launch(world: World, extraEnvironment: Record<string, string>): void {
  // 上一次起留下的端口文件不算：等这一次写的
  rmSync(devToolsPortFile(world), { force: true });
  const executable = join(world.installedApp, 'Contents', 'MacOS', APP_NAME);
  spawn(executable, ['--remote-debugging-port=0'], {
    env: {
      PATH: process.env.PATH,
      HOME: join(world.home, 'user'),
      OPENATELIER_HOME: world.home,
      OPENATELIER_TEST_HIDDEN: '1',
      [TEST_HOOK_VARIABLES.launchDirectly]: '1',
      ...extraEnvironment,
    },
    stdio: 'ignore',
    detached: true,
  }).unref();
}

async function waitFor<T>(what: string, read: () => T | undefined, timeoutMs: number): Promise<T> {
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

/** Chromium 把调试端口写在用户数据目录的 DevToolsActivePort 第一行。 */
function devToolsPortOf(world: World): number | undefined {
  const file = devToolsPortFile(world);
  if (!existsSync(file)) {
    return undefined;
  }
  const port = Number.parseInt(readFileSync(file, 'utf8').split('\n')[0] ?? '', 10);
  return Number.isSafeInteger(port) && port > 0 ? port : undefined;
}

/** 接上应用的页面，等它启动完（`body[data-ready]`）。 */
async function connectPage(world: World): Promise<Page> {
  const port = await waitFor('调试端口', () => devToolsPortOf(world), STARTUP_TIMEOUT_MS);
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
  // 写成字符串：这个脚本跑在 Node 里，类型检查不带 DOM
  await page.waitForFunction("document.body.dataset.ready === 'true'", undefined, {
    timeout: STARTUP_TIMEOUT_MS,
  });
  return page;
}

function updateLogOf(world: World): string {
  return existsSync(world.updateLog) ? readFileSync(world.updateLog, 'utf8') : '';
}

function swapResultOf(world: World): AppInstallResult | undefined {
  if (!existsSync(world.paths.swapResultFile)) {
    return undefined;
  }
  return appInstallResultSchema.parse(JSON.parse(readFileSync(world.paths.swapResultFile, 'utf8')));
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
async function stopProcessesUnder(root: string): Promise<void> {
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
}

/** 「应用程序」里那个包的界面主进程在跑（主程序后面没跟 .js 的那个）。 */
function isAppRunning(world: World): boolean {
  const program = join(world.installedApp, 'Contents', 'MacOS', APP_NAME);
  return execFileSync('/bin/ps', ['-axww', '-o', 'command='], { encoding: 'utf8' })
    .split('\n')
    .some((line) => line.includes(program) && !/\.js( |$)/.test(line));
}

/** 页面经 preload 调装更新：装不了回原因；装得了应用就退出，调用跟着断开。 */
function requestInstall(page: Page, version: string): Promise<unknown> {
  return page.evaluate(`globalThis.openatelierAppUpdate.install(${JSON.stringify(version)})`);
}

async function rejectsOtherIdentity(world: World, otherKeys: Keys, newApp: string): Promise<void> {
  step('另一张证书签的新包：装之前按运行中应用的身份核，拒掉');
  const staged = world.paths.stagedAppOf(NEW_VERSION, APP_NAME);
  copyApp(newApp, staged);
  signApp(staged, {
    channel: 'alpha',
    identity: {
      p12File: otherKeys.p12File,
      p12PasswordFile: otherKeys.p12PasswordFile,
      certificateSha1: otherKeys.certificateSha1,
    },
  });
  launch(world, {});
  const page = await connectPage(world);
  const answer = await requestInstall(page, NEW_VERSION);
  check(
    JSON.stringify(answer) === JSON.stringify({ reason: '安装包签名校验失败：不是同一个身份签的' }),
    `回的是「不是同一个身份签的」（${JSON.stringify(answer)}）`,
  );
  check(versionOf(world.installedApp) === '0.0.1', '「应用程序」里还是旧版');
  rmSync(staged, { recursive: true, force: true });
  await stopProcessesUnder(world.root);
}

async function installs(world: World, newApp: string): Promise<void> {
  step('换上新版：旧版退出，换包脚本换包、打开新版，新版画出画布、host 起好后报起好');
  copyApp(newApp, world.paths.stagedAppOf(NEW_VERSION, APP_NAME));
  launch(world, {});
  const page = await connectPage(world);
  void requestInstall(page, NEW_VERSION).catch(() => undefined);
  await waitFor(
    '换包脚本报告起好或者退回',
    () => (/报告起好了|没报告起好|中止/.test(updateLogOf(world)) ? true : undefined),
    SWAP_TIMEOUT_MS,
  );
  console.log(updateLogOf(world));
  check(updateLogOf(world).includes(`${NEW_VERSION} 报告起好了`), '新版报了起好');
  check(versionOf(world.installedApp) === '0.0.2', '「应用程序」里是新版');
  check(
    readdirSync(world.paths.previous).join() === `app-${OLD_VERSION}`,
    '「上一个」是旧版，目录名不带 .app',
  );
  check(!existsSync(world.paths.trialFile), '「试用中」删掉了');
  // host 的检查器（0225）接上以前，结果交不出去，留在文件里；接上以后交出去、文件删掉
  const result = swapResultOf(world);
  check(
    result === undefined || (result.outcome === 'installed' && result.to === NEW_VERSION),
    `结果是装上了（${JSON.stringify(result ?? '已交给 host')}）`,
  );
  await stopProcessesUnder(world.root);
}

async function rollsBack(world: World, newApp: string): Promise<void> {
  step('新版不报起好（测试开关）：90 秒后换包脚本停掉新版、换回旧版并打开');
  copyApp(newApp, world.paths.stagedAppOf(NEW_VERSION, APP_NAME));
  launch(world, { [TEST_HOOK_VARIABLES.skipHealthyVersion]: NEW_VERSION });
  const page = await connectPage(world);
  const startedAt = Date.now();
  void requestInstall(page, NEW_VERSION).catch(() => undefined);
  await waitFor(
    '换包脚本报告起好或者退回',
    () => (/报告起好了|没报告起好|中止/.test(updateLogOf(world)) ? true : undefined),
    SWAP_TIMEOUT_MS,
  );
  const result = await waitFor('换包结果', () => swapResultOf(world), STARTUP_TIMEOUT_MS);
  console.log(updateLogOf(world));
  check(result.outcome === 'rolled-back', `结果是退回了（${JSON.stringify(result)}）`);
  check(versionOf(world.installedApp) === '0.0.1', '「应用程序」里换回了旧版');
  check(
    versionOf(world.paths.stagedAppOf(NEW_VERSION, APP_NAME)) === '0.0.2',
    '没起来的新包回到了 staging',
  );
  check(!existsSync(world.paths.trialFile), '「试用中」删掉了');
  check(
    await waitFor(
      '旧版重新打开',
      () => (isAppRunning(world) ? true : undefined),
      STARTUP_TIMEOUT_MS,
    ),
    '旧版重新打开了',
  );
  console.log(
    `  从点安装到换回用了 ${String(Math.round((Date.now() - startedAt) / MILLISECONDS_PER_SECOND))} 秒`,
  );
  await stopProcessesUnder(world.root);
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'oa-update-e2e-'));
  try {
    step('现生成两套一次性钥匙（一套签测试包，另一套当「别人的证书」）');
    const keys = makeKeys(root, 'keys');
    const otherKeys = makeKeys(root, 'other-keys');
    step(`打测试包 ${OLD_VERSION}`);
    const oldApp = packageTestApp(keys, OLD_VERSION, join(root, 'build-old'));
    step(`打测试包 ${NEW_VERSION}`);
    const newApp = packageTestApp(keys, NEW_VERSION, join(root, 'build-new'));

    const world = makeWorld(root, 'install', oldApp);
    await rejectsOtherIdentity(world, otherKeys, newApp);
    await installs(world, newApp);
    await rollsBack(makeWorld(root, 'roll-back', oldApp), newApp);
    console.log('\n全部通过');
  } finally {
    await stopProcessesUnder(root);
    // 测试自己的临时目录（含一次性钥匙），不进废纸篓
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: REMOVE_RETRIES,
      retryDelay: REMOVE_RETRY_DELAY_MS,
    });
  }
}

const release = await holdMachineLock({
  label: 'test:update-install',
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
