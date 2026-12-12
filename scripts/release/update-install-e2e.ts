/**
 * `pnpm test:update-install`：软件更新「装」这一半的无窗口端到端（需求 0226，设计第 13.2 节）。慢（要打两个包），
 * 不进门禁，改到换包、起好判定、打包时手动跑，结果记进需求文档的验收记录。
 *
 * - 现生成一套一次性的钥匙（自签名证书，不进仓库、不进钥匙串），`package:app --test` 打 0.0.1、0.0.2 两个测试包，
 *   用 rcodesign 照正式流程签，DR 写这张证书；再用缓存着的 0.0.1-beta 测试包那套钥匙打一个新版 beta 测试包
 *   （`test-packages.ts`，需求 0249）；
 * - 应用装在这里自己建的临时「应用程序」目录，数据目录也是临时的，不碰真的「应用程序」和任何真实数据；
 * - 应用直接执行主程序起（窗口不显示、不进程序坞），带 `--remote-debugging-port`，经 CDP 在页面里调
 *   `openatelierAppUpdate.install`，跟用户点按钮走的是同一条路；换包脚本也直接执行新包的主程序（测试开关）。
 *
 * 四个场景：另一张证书签的包被拒；换上新版、新版报起好；新版不报起好，90 秒后自动换回旧版并打开（起不来自动退回的验收）；
 * 装着缓存的 0.0.1-beta，从假 GitHub 读新总清单（带插件条目、软件条目带 hostPluginApi、还有一条坏的插件条目），
 * 自己查到、下载、换上新版（设计验收 31、36 的软件那半）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { appUpdatePaths } from '@openatelier/host-core/app-update-install';
import { signIndex } from '@openatelier/host-core/release-signing';
import { shellSocketPathOf } from '@openatelier/host/launcher';
import {
  appInstallResultSchema,
  type AppInstallResult,
  productManifestSchema,
  RELEASE_REPOSITORY,
} from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { coreVersionOf } from '@openatelier/sdk';
import { type FakeGitHubReleases, startFakeGitHubReleases } from '@openatelier/testkit/node';
import { environmentWithout, GIT_LOCATION_VARIABLES } from '../lib/git-environment.ts';
import { appEntryOf } from './app-release.ts';
import { jsonFileBytes } from './json-file.ts';
import { readPackageResult, zipBesideResult } from './package-result.ts';
import { composeIndex } from './release-index.ts';
import {
  APP_ENTRY_FILE,
  appTagOf,
  INDEX_FILE,
  INDEX_SIGNATURE_FILE,
  indexTagOf,
} from './release-tags.ts';
import { signApp } from './sign-app.ts';
import {
  check,
  connectAppPage,
  copyApp,
  discardScratch,
  type InstalledTestApp,
  launchTestApp,
  runWithMachineLock,
  STARTUP_TIMEOUT_MS,
  step,
  stopProcessesUnder,
  waitFor,
} from './test-app-session.ts';
import {
  CACHED_RELEASES,
  cachedReleasePackage,
  type CachedTestPackage,
  packageTestApp,
  type TestKeys,
  type TestPackage,
  writeTestKeys,
} from './test-packages.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
const OLD_VERSION = '0.0.1-alpha';
const NEW_VERSION = '0.0.2-alpha';
/** 缓存着的 0.0.1-beta 要更新到的新版：用现在的代码、缓存里那套钥匙打。 */
const NEW_BETA_VERSION = '0.0.2-beta';
/** 换包脚本等起好最多 90 秒，再加上旧版退出、新版起来、退回的时间。 */
const SWAP_TIMEOUT_MS = 240_000;
const MILLISECONDS_PER_SECOND = 1000;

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
interface World extends InstalledTestApp {
  readonly root: string;
  readonly paths: ReturnType<typeof appUpdatePaths>;
  readonly updateLog: string;
}

function makeWorld(root: string, name: string, oldApp: string): World {
  const worldRoot = join(root, name);
  // 装着的应用跟旧包同名（包名按通道定）
  const appName = basename(oldApp, '.app');
  const installedApp = join(worldRoot, 'Applications', `${appName}.app`);
  copyApp(oldApp, installedApp);
  const home = join(worldRoot, 'home');
  return {
    root: worldRoot,
    appName,
    installedApp,
    home,
    paths: appUpdatePaths(home),
    updateLog: join(home, 'desktop', 'logs', 'update.log'),
  };
}

function updateLogOf(world: World): string {
  return existsSync(world.updateLog) ? readFileSync(world.updateLog, 'utf8') : '';
}

/**
 * 换包结果：换包脚本写在 `swap-result.json` 里；重新打开的应用一起来就把它交给 host（经 host.sock），host 记进 `state.json` 的
 * `lastResult`，交完文件就删。两处都看：只看文件的话，应用交得快、文件在两次查看之间就没了，会一直等到超时（需求 0262 查出的偶发）。
 */
function swapResultOf(world: World): AppInstallResult | undefined {
  if (existsSync(world.paths.swapResultFile)) {
    return appInstallResultSchema.parse(
      JSON.parse(readFileSync(world.paths.swapResultFile, 'utf8')),
    );
  }
  if (!existsSync(world.paths.stateFile)) {
    return undefined;
  }
  const saved: unknown = JSON.parse(readFileSync(world.paths.stateFile, 'utf8'));
  const recorded: unknown =
    typeof saved === 'object' && saved !== null ? Reflect.get(saved, 'lastResult') : undefined;
  return recorded === undefined ? undefined : appInstallResultSchema.parse(recorded);
}

/** 停掉这个场景起的进程，核它的 host.sock 也收掉了（套接字在共用的私有目录里，不随数据目录删，需求 0262）。 */
async function stopWorld(world: World): Promise<void> {
  await stopProcessesUnder(world.root);
  check(!existsSync(shellSocketPathOf(world.home)), 'host.sock 收掉了');
}

/** 「应用程序」里那个包的界面主进程在跑（主程序后面没跟 .js 的那个）。 */
function isAppRunning(world: World): boolean {
  const program = join(world.installedApp, 'Contents', 'MacOS', world.appName);
  return execFileSync('/bin/ps', ['-axww', '-o', 'command='], { encoding: 'utf8' })
    .split('\n')
    .some((line) => line.includes(program) && !/\.js( |$)/.test(line));
}

/** 页面经 preload 调装更新：装不了回原因；装得了应用就退出，调用跟着断开。 */
function requestInstall(page: Page, version: string): Promise<unknown> {
  return page.evaluate(`globalThis.openatelierAppUpdate.install(${JSON.stringify(version)})`);
}

async function rejectsOtherIdentity(
  world: World,
  otherKeys: TestKeys,
  newApp: string,
): Promise<void> {
  step('另一张证书签的新包：装之前按运行中应用的身份核，拒掉');
  const staged = world.paths.stagedAppOf(NEW_VERSION, world.appName);
  copyApp(newApp, staged);
  signApp(staged, {
    channel: 'alpha',
    identity: {
      p12File: otherKeys.p12File,
      p12PasswordFile: otherKeys.p12PasswordFile,
      certificateSha1: otherKeys.certificateSha1,
    },
  });
  launchTestApp(world, {});
  const page = await connectAppPage(world.home);
  const answer = await requestInstall(page, NEW_VERSION);
  check(
    JSON.stringify(answer) === JSON.stringify({ reason: '安装包签名校验失败：不是同一个身份签的' }),
    `回的是「不是同一个身份签的」（${JSON.stringify(answer)}）`,
  );
  check(versionOf(world.installedApp) === '0.0.1', '「应用程序」里还是旧版');
  rmSync(staged, { recursive: true, force: true });
  await stopWorld(world);
}

async function installs(world: World, newApp: string): Promise<void> {
  step('换上新版：旧版退出，换包脚本换包、打开新版，新版画出画布、host 起好后报起好');
  copyApp(newApp, world.paths.stagedAppOf(NEW_VERSION, world.appName));
  launchTestApp(world, {});
  const page = await connectAppPage(world.home);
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
  await stopWorld(world);
}

async function rollsBack(world: World, newApp: string): Promise<void> {
  step('新版不报起好（测试开关）：90 秒后换包脚本停掉新版、换回旧版并打开');
  copyApp(newApp, world.paths.stagedAppOf(NEW_VERSION, world.appName));
  launchTestApp(world, { [TEST_HOOK_VARIABLES.skipHealthyVersion]: NEW_VERSION });
  const page = await connectAppPage(world.home);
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
    versionOf(world.paths.stagedAppOf(NEW_VERSION, world.appName)) === '0.0.2',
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
  await stopWorld(world);
}

/** 页面里点一个按钮：等它出现再用 DOM 的 click 点（不动真鼠标，窗口也不显示）。 */
async function clickWhenShown(page: Page, selector: string): Promise<void> {
  await page.waitForSelector(selector, { state: 'attached', timeout: STARTUP_TIMEOUT_MS });
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

/** 总清单里的一个插件：只看旧版读不读得了这样的总清单，包不会被下载，附件信息随便填。 */
const LISTED_PLUGIN = {
  manifest: productManifestSchema.parse(testProductManifestOf()),
  attachment: {
    name: 'tester.product-0.1.0-beta.oaplugin',
    size: 1,
    sha256: createHash('sha256').update('插件包不会被下载').digest('hex'),
  },
};
/** 以后的流水线写出新种类那样的插件条目：这一版读不懂，只丢这一条，软件照常更新（验收 36 的软件那半）。 */
const UNREADABLE_PLUGIN_ENTRY = { beta: { version: 1, kind: 'future-kind' }, release: null };

/**
 * 照流水线往假 GitHub 发新版 beta（zip 和软件条目），再发一份用缓存里那套清单私钥签的总清单 `index-1`：软件条目带
 * hostPluginApi，有一条插件条目、一条坏的插件条目。
 */
function publishNewBeta(github: FakeGitHubReleases, keys: TestKeys, newBeta: TestPackage): void {
  const result = readPackageResult(newBeta.result);
  const zipFile = zipBesideResult(newBeta.result, result);
  // 打包时的那个提交（结果里是前 8 位）展开成完整的：跑一趟二三十分钟，这期间检出可能又提交过，不能取现在的 HEAD
  const alphaCommit = execFileSync('git', ['rev-parse', '--verify', `${result.commit}^{commit}`], {
    cwd: REPOSITORY,
    encoding: 'utf8',
    env: environmentWithout(GIT_LOCATION_VARIABLES),
  }).trim();
  const entry = appEntryOf({
    plan: {
      isPublishing: false,
      alphaCommit,
      app: {
        decision: 'publish',
        version: result.version,
        tag: appTagOf(result.version),
        changes: [],
      },
      plugins: {},
      seeds: [],
      index: 'rebuild',
    },
    result,
    publishedAt: new Date().toISOString(),
  });
  github.publishWithAssets(
    { tag: entry.tag, isPrerelease: true, targetCommit: alphaCommit },
    { [result.zip.name]: readFileSync(zipFile), [APP_ENTRY_FILE]: jsonFileBytes(entry) },
  );
  const composed = composeIndex({
    apps: [entry],
    plugins: [{ ...LISTED_PLUGIN, publishedAt: entry.publishedAt }],
    withdrawals: [],
    sequence: 1,
    generatedAt: entry.publishedAt,
    repository: RELEASE_REPOSITORY,
  });
  const index = {
    ...composed,
    plugins: { ...composed.plugins, 'tester.unreadable': UNREADABLE_PLUGIN_ENTRY },
  };
  check(
    entry.hostPluginApi !== undefined && LISTED_PLUGIN.manifest.id in index.plugins,
    '新总清单的软件条目带 hostPluginApi、有插件条目',
  );
  const bytes = jsonFileBytes(index);
  github.publishWithAssets(
    { tag: indexTagOf(index.sequence) },
    {
      [INDEX_FILE]: bytes,
      [INDEX_SIGNATURE_FILE]: signIndex(bytes, readFileSync(keys.indexKeyFile, 'utf8')),
    },
  );
}

async function updatesFromCachedBeta(
  root: string,
  cached: CachedTestPackage,
  newBeta: TestPackage,
): Promise<void> {
  step(
    `装着缓存的 ${cached.version}：从假 GitHub 读新总清单，自己查到 ${NEW_BETA_VERSION}、下载、核过、换上，新版报起好`,
  );
  const github = await startFakeGitHubReleases(RELEASE_REPOSITORY);
  const world = makeWorld(root, 'from-cached-beta', cached.app);
  try {
    publishNewBeta(github, cached.keys, newBeta);
    launchTestApp(world, { [TEST_HOOK_VARIABLES.updateBaseUrl]: github.baseUrl });
    const page = await connectAppPage(world.home);
    // 旧版起来 5 秒后第一次检查，查到新版浮岛上才有更新按钮；照用户的点法：打开面板、更新、重启并安装、确认
    await clickWhenShown(page, '[data-island-update]');
    await clickWhenShown(page, '[data-update-action="download"]');
    await clickWhenShown(page, '[data-update-action="install"]');
    const confirm = '[data-update-confirm="install"] [data-update-action="confirm"]';
    await page.waitForSelector(confirm, { state: 'attached', timeout: STARTUP_TIMEOUT_MS });
    // 确认以后旧版退出，页面跟着断开
    void page
      .evaluate(`document.querySelector(${JSON.stringify(confirm)}).click()`)
      .catch(() => undefined);
    await waitFor(
      '换包脚本报告起好或者退回',
      () => (/报告起好了|没报告起好|中止/.test(updateLogOf(world)) ? true : undefined),
      SWAP_TIMEOUT_MS,
    );
    console.log(updateLogOf(world));
    check(updateLogOf(world).includes(`${NEW_BETA_VERSION} 报告起好了`), '新版报了起好');
    check(
      versionOf(world.installedApp) === coreVersionOf(NEW_BETA_VERSION),
      '「应用程序」里是新版',
    );
  } finally {
    // 前面没过时这里不再核，免得盖掉真正的原因；套接字照样由 stopProcessesUnder 删
    await stopProcessesUnder(world.root);
    await github.close();
  }
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'oa-update-e2e-'));
  try {
    step('现生成两套一次性钥匙（一套签测试包，另一套当「别人的证书」）');
    const keys = writeTestKeys(join(root, 'keys'));
    const otherKeys = writeTestKeys(join(root, 'other-keys'));
    const repository = REPOSITORY;
    step(`打测试包 ${OLD_VERSION}`);
    const oldApp = packageTestApp({
      repository,
      keys,
      version: OLD_VERSION,
      out: join(root, 'build-old'),
      seeds: 'without',
    }).app;
    step(`打测试包 ${NEW_VERSION}`);
    const newApp = packageTestApp({
      repository,
      keys,
      version: NEW_VERSION,
      out: join(root, 'build-new'),
      seeds: 'without',
    }).app;
    const cached = cachedReleasePackage(repository, CACHED_RELEASES.firstBeta);
    step(`用缓存里 ${cached.version} 那套钥匙打测试包 ${NEW_BETA_VERSION}`);
    const newBeta = packageTestApp({
      repository,
      keys: cached.keys,
      version: NEW_BETA_VERSION,
      out: join(root, 'build-new-beta'),
      seeds: 'without',
    });

    const world = makeWorld(root, 'install', oldApp);
    await rejectsOtherIdentity(world, otherKeys, newApp);
    await installs(world, newApp);
    await rollsBack(makeWorld(root, 'roll-back', oldApp), newApp);
    await updatesFromCachedBeta(root, cached, newBeta);
    console.log('\n全部通过');
  } finally {
    await discardScratch(root);
  }
}

await runWithMachineLock('test:update-install', run);
