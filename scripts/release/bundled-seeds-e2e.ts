/**
 * `pnpm test:bundled-seeds`：安装包带的插件包在打好的包里的无窗口端到端（需求 0268 的 V36，方案第 2.9 节）。慢（要打一个测试包，
 * 第一次还要在 1.0.0-beta 那个提交上打一个旧包缓存起来），不进门禁；合回 alpha 前的整体验收里跑，改到种子、插件仓、打包时手动跑。
 *
 * - 用缓存着的 1.0.0-beta 测试包那套钥匙：假画布（testkit 的界面系统插件夹具）签好、写成种子、种子清单签好，打一个带种子的
 *   新测试包；旧包认的是它自己 `app.json` 里那把公钥，新包、种子都得用同一套；
 * - 两个包装在临时的「应用程序」目录，共用一个带中文和空格的数据目录；窗口不显示、不进程序坞，经 CDP 看页面；查更新的地址
 *   指向连不上的本机端口，不碰 GitHub；不卸载、不撤回，不往废纸篓里放东西。
 *
 * 走一遍：新包第一次打开，种子装上、画布插件画出来，真的设置插件（需求 0269）也从种子装上、点齿轮打得开 → 「市场」更新到
 * 0.2.0（直接放进插件仓），自带的那版成了上一个 → 退回
 * 1.0.0-beta：照常开，等它的 host 读过插件仓（日志里那一条，原因是不兼容），两版都在、记录没变（旧版不认这个插件的接口级别，
 * 只当不兼容，不动它）→ 再升上来：照常开，跑的是
 * 0.2.0，「上一个」还在，自带的那一版重新记上。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { productManifestSchema } from '@openatelier/protocol';
import { configPaths, z } from '@openatelier/sdk';
import {
  packPluginFixture,
  UI_ROLE_LABELS,
  uiRolePlugin,
  uiRolePluginId,
  type PackedPlugin,
} from '@openatelier/testkit/node';
import { writeSeedsDirectory } from './release-seeds.ts';
import { readSigningConfig } from './signing-keys.ts';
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
import { CACHED_RELEASES, cachedReleasePackage, packageTestApp } from './test-packages.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
/** 比 1.0.0-beta 新的一版：同一个通道，同一个应用身份、同一个数据目录。 */
const NEW_VERSION = '1.1.0-beta';
const BUNDLED_CANVAS = '0.1.0-beta';
/** 种子里真的设置插件（需求 0269）：仓库 plugins/settings 照这个版本打。 */
const BUNDLED_SETTINGS = '0.1.0-beta';
const SETTINGS = 'openatelier.settings';
const SETTINGS_SOURCE = join(REPOSITORY, 'plugins', 'settings');
const MARKET_CANVAS = '0.2.0-beta';
const CANVAS = uiRolePluginId('canvas');
/** 查更新的地址：连不上的本机端口，测试包不碰 GitHub。 */
const UNREACHABLE = 'http://127.0.0.1:9';
/** 画布插件画出来最多等这么久（第一次打开要装种子）。 */
const RENDER_TIMEOUT_MS = 120_000;

const versionSchema = z.object({ version: z.string() });
const installedSchema = z.object({
  plugins: z.record(
    z.string(),
    z.object({
      origin: z.string(),
      current: versionSchema,
      previous: versionSchema.optional(),
      bundled: versionSchema.optional(),
    }),
  ),
});

/** 假画布这一版，用 `signingKeyPem` 签。 */
function packCanvas(root: string, version: string, signingKeyPem: string): Promise<PackedPlugin> {
  const request = uiRolePlugin('canvas', version);
  return packPluginFixture({
    source: request.source,
    version,
    overlay: request.overlay ?? {},
    outDirectory: join(root, 'canvas', version),
    signingKeyPem,
  });
}

/** 一个包装进它自己的临时「应用程序」目录，用共用的数据目录；界面语言先定成中文。 */
function installApp(root: string, app: string, label: string): InstalledTestApp {
  const appName = basename(app, '.app');
  const installedApp = join(root, `Applications-${label}`, `${appName}.app`);
  copyApp(app, installedApp);
  const home = join(root, '数据 目录');
  const generalFile = join(home, configPaths('general').file);
  if (!existsSync(generalFile)) {
    mkdirSync(dirname(generalFile), { recursive: true });
    writeFileSync(generalFile, `${JSON.stringify({ version: 1, language: 'zh-CN' })}\n`);
  }
  return { appName, installedApp, home };
}

function recordOf(home: string, id: string) {
  const installed = installedSchema.parse(
    JSON.parse(readFileSync(join(home, 'plugins', 'installed.json'), 'utf8')),
  );
  return installed.plugins[id];
}

function canvasRecordOf(home: string) {
  return recordOf(home, CANVAS);
}

function hasVersionDirectory(home: string, version: string): boolean {
  return existsSync(join(home, 'plugins', 'store', CANVAS, version));
}

/** 起一个包、等页面起来，做完 `inspect` 再停掉它起的全部进程。 */
async function runOnce(
  root: string,
  installed: InstalledTestApp,
  inspect: (page: Page) => Promise<void>,
): Promise<void> {
  launchTestApp(installed, { [TEST_HOOK_VARIABLES.updateBaseUrl]: UNREACHABLE });
  try {
    await inspect(await connectAppPage(installed.home));
  } finally {
    await stopProcessesUnder(root);
  }
}

async function waitForCanvas(page: Page, version: string): Promise<void> {
  await page
    .getByText(`${UI_ROLE_LABELS.canvas} ${version}`)
    .waitFor({ state: 'visible', timeout: RENDER_TIMEOUT_MS });
}

/** 种子清单里的一个包：照打好的包读清单和字节。 */
function seedPackageOf(packed: PackedPlugin) {
  return {
    manifest: productManifestSchema.parse(JSON.parse(readFileSync(packed.manifestFile, 'utf8'))),
    name: basename(packed.file),
    bytes: readFileSync(packed.file),
  };
}

/** 打一个带种子（假画布 0.1.0、真的设置）的新测试包，用缓存着的 1.0.0-beta 那套钥匙签。 */
async function packageNewApp(root: string): Promise<{ app: string; indexKeyPem: string }> {
  const cached = cachedReleasePackage(REPOSITORY, CACHED_RELEASES.pluginSkeleton);
  const indexKeyPem = readFileSync(cached.keys.indexKeyFile, 'utf8');
  const canvas = await packCanvas(root, BUNDLED_CANVAS, indexKeyPem);
  const settings = await packPluginFixture({
    source: SETTINGS_SOURCE,
    version: BUNDLED_SETTINGS,
    outDirectory: join(root, 'settings'),
    signingKeyPem: indexKeyPem,
  });
  const seeds = join(root, 'seeds');
  await writeSeedsDirectory({
    out: seeds,
    app: NEW_VERSION,
    packages: [seedPackageOf(canvas), seedPackageOf(settings)],
    privateKeyPem: indexKeyPem,
    publicKey: readSigningConfig(cached.keys.signingConfig).indexPublicKey,
  });
  const { app } = packageTestApp({
    repository: REPOSITORY,
    keys: cached.keys,
    version: NEW_VERSION,
    out: join(root, 'build'),
    seeds: { directory: seeds },
  });
  return { app, indexKeyPem };
}

/** 一趟里共用的：临时目录、两个装好的包（共用数据目录）、签假画布的那把钥匙。 */
interface Journey {
  readonly root: string;
  readonly newApp: InstalledTestApp;
  readonly oldApp: InstalledTestApp;
  readonly indexKeyPem: string;
}

// 点齿轮开设置（需求 0269）：设置是从种子装上的界面系统插件，开得出来就是它起好了
async function openSettings(page: Page): Promise<void> {
  await page
    .getByRole('toolbar', { name: '浮岛' })
    .getByRole('button', { name: '设置', exact: true })
    .click();
  await page
    .getByRole('region', { name: '设置' })
    .waitFor({ state: 'visible', timeout: RENDER_TIMEOUT_MS });
}

async function firstOpen(journey: Journey): Promise<void> {
  step('新包第一次打开：种子装上，画布插件画出来，设置打得开');
  await runOnce(journey.root, journey.newApp, async (page) => {
    await waitForCanvas(page, BUNDLED_CANVAS);
    await openSettings(page);
  });
  const canvas = canvasRecordOf(journey.newApp.home);
  check(canvas?.origin === 'bundled', '假画布从安装包装上（origin bundled）');
  check(canvas?.bundled?.version === BUNDLED_CANVAS, '记下了自带的那一版');
  const settings = recordOf(journey.newApp.home, SETTINGS);
  check(settings?.origin === 'bundled', '设置从安装包装上（origin bundled）');
  check(settings?.current.version === BUNDLED_SETTINGS, `设置用的是自带的 ${BUNDLED_SETTINGS}`);
}

async function updateFromMarket(journey: Journey): Promise<void> {
  step(`「市场」更新到 ${MARKET_CANVAS}（直接放进插件仓）`);
  const market = await packCanvas(journey.root, MARKET_CANVAS, journey.indexKeyPem);
  await placePluginPackage(journey.newApp.home, market.file);
  check(
    canvasRecordOf(journey.newApp.home)?.previous?.version === BUNDLED_CANVAS,
    '自带的那版成了上一个',
  );
}

function hostLogOf(home: string): string {
  const file = join(home, 'logs', 'host.log');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

/**
 * 等旧版 host 读过插件仓（一审 S5）：页面起好不等于 host 已经整理过插件仓。旧版不认假画布要的接口级别，读插件仓时记一条
 * 「插件仓里的 <id> <版本> 加载前没核过」，原因是不兼容（`api-too-new`），不是文件坏了。只看这次起以后写的。
 */
async function waitForOldHostReading(home: string, logOffset: number): Promise<string> {
  const marker = `插件仓里的 ${CANVAS} ${MARKET_CANVAS} 加载前没核过`;
  return waitFor(
    '旧版 host 读过插件仓',
    () =>
      hostLogOf(home)
        .slice(logOffset)
        .split('\n')
        .find((line) => line.includes(marker)),
    STARTUP_TIMEOUT_MS,
  );
}

async function downgradeToOld(journey: Journey): Promise<void> {
  step('退回 1.0.0-beta：照常开，读过插件仓以后两版都在、记录没变');
  const { home } = journey.oldApp;
  const logOffset = hostLogOf(home).length;
  let reading = '';
  await runOnce(journey.root, journey.oldApp, async () => {
    reading = await waitForOldHostReading(home, logOffset);
  });
  check(reading.includes('api-too-new'), `旧版把假画布当不兼容，不是文件坏了（${reading}）`);
  const canvas = canvasRecordOf(home);
  check(canvas?.current.version === MARKET_CANVAS, `现在用的还是 ${MARKET_CANVAS}`);
  check(canvas?.previous?.version === BUNDLED_CANVAS, `上一个还是 ${BUNDLED_CANVAS}`);
  const hasBoth =
    hasVersionDirectory(home, MARKET_CANVAS) && hasVersionDirectory(home, BUNDLED_CANVAS);
  check(hasBoth, '两版的版本目录都在');
}

async function upgradeAgain(journey: Journey): Promise<void> {
  step(`再升上来：照常开，跑的是 ${MARKET_CANVAS}，上一个还在`);
  const { home } = journey.newApp;
  await runOnce(journey.root, journey.newApp, (page) => waitForCanvas(page, MARKET_CANVAS));
  const canvas = canvasRecordOf(home);
  check(canvas?.current.version === MARKET_CANVAS, `现在用的是 ${MARKET_CANVAS}`);
  check(canvas?.previous?.version === BUNDLED_CANVAS, '「上一个」没丢');
  check(canvas?.bundled?.version === BUNDLED_CANVAS, '自带的那一版记着');
  // 打包的 host 用的是这台电脑真的废纸篓：这一趟一样东西都不该往那儿挪
  check(!existsSync(join(home, 'plugins', 'trash-pending')), '没有要挪进废纸篓的东西');
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'oa-seeds-'));
  try {
    step(
      `打带种子的测试包 ${NEW_VERSION}（假画布 ${BUNDLED_CANVAS}），用缓存着的 1.0.0-beta 那套钥匙`,
    );
    const { app, indexKeyPem } = await packageNewApp(root);
    const old = cachedReleasePackage(REPOSITORY, CACHED_RELEASES.pluginSkeleton).app;
    const journey: Journey = {
      root,
      newApp: installApp(root, app, 'new'),
      oldApp: installApp(root, old, 'old'),
      indexKeyPem,
    };
    await firstOpen(journey);
    await updateFromMarket(journey);
    await downgradeToOld(journey);
    await upgradeAgain(journey);
    console.log('\n全部通过');
  } finally {
    await discardScratch(root);
  }
}

await runWithMachineLock('test:bundled-seeds', run);
