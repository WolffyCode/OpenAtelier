/**
 * `pnpm test:plugin-package`：插件在打好的包里的无窗口端到端（需求 0259，设计验收 1、33 的〔打包〕那半）。慢（要打一个测试包），
 * 不进门禁；合回 alpha 前的整体验收里跑，改到打包、同源取前端部分、插件仓、插件签名时手动跑。
 *
 * - 现生成一套一次性钥匙，`package:app --test` 打一个 beta 测试包（空壳，一个插件都不带）；两个回声夹具用同一套钥匙签好、发到
 *   假插件市场（testkit 的那一份，总清单也用这套钥匙签）：装着的测试包只认打它的那套钥匙；
 * - 应用装在临时的「应用程序」目录，数据目录带中文和空格；窗口不显示、不进程序坞，经 CDP 操作页面（发的是页面里的输入事件，
 *   不动真鼠标、不抢焦点）；不卸载、不撤回，不往废纸篓里放东西。
 *
 * 走一遍：0 个插件时页面起来、浮岛和画布在，空画布正中写「还没有装插件」，空白卡写「还没有插件提供卡片」，「去装插件」打开设置的「界面插件」页；在这一页的市场里
 * 装回声卡（顺带装回声服务），装进带中文和空格的插件仓；回到画布选回声卡，前端部分经 `openatelier://app/plugins/…` 取到，
 * 发一句回声回来；整趟页面没有报错。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { configPaths } from '@openatelier/sdk';
import { cacheDir } from '../lib/cache-dir.ts';
import {
  packPluginFixture,
  PLUGIN_SOURCES,
  startPluginMarket,
  type PluginMarket,
  type PublishedPackage,
} from '@openatelier/testkit/node';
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
  waitUntilReady,
} from './test-app-session.ts';
import { packageTestApp, writeTestKeys } from './test-packages.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
/** beta 通道：装着的应用才去假 GitHub 拉总清单。 */
const APP_VERSION = '0.0.2-beta';
const PLUGIN_VERSION = '0.1.0-beta';
const ECHO_SERVICE = 'openatelier.test-echo';
const ECHO_CARD = 'openatelier.test-echo-card';
/** 页面上每一步最多等这么久（经 CDP 接上的页面默认不限时，卡住就一直等）；装插件要下载、核、换上，机器忙时慢。 */
const STEP_TIMEOUT_MS = 120_000;
const ECHO_CARD_FILES = `openatelier://app/plugins/${ECHO_CARD}/`;
const ECHO_TEXT = '打包里的回声';
const ERROR_MESSAGE = 'error';
const QUARTER = 0.25;
/** 没过时打出页面上前这么多个字。 */
const SCENE_TEXT_LENGTH = 800;

/** 两个回声夹具用这把钥匙签好，发到一个用同一把钥匙签总清单的假插件市场。 */
async function publishEchoPlugins(root: string, signingKeyPem: string): Promise<PluginMarket> {
  const market = await startPluginMarket({ signingKeyPem });
  const pack = async (id: string, source: string): Promise<PublishedPackage> => {
    const outDirectory = join(root, 'plugins', id);
    const packed = await packPluginFixture({
      source,
      version: PLUGIN_VERSION,
      outDirectory,
      signingKeyPem,
    });
    return { id, file: packed.file };
  };
  await market.publish([
    await pack(ECHO_SERVICE, PLUGIN_SOURCES.echoService),
    await pack(ECHO_CARD, PLUGIN_SOURCES.echoCard),
  ]);
  return market;
}

/** 测试包装进临时的「应用程序」目录；数据目录带中文和空格，界面语言先定成中文（下面按中文文案找）。 */
function installApp(root: string, app: string): InstalledTestApp {
  const appName = basename(app, '.app');
  const installedApp = join(root, 'Applications', `${appName}.app`);
  copyApp(app, installedApp);
  const home = join(root, '数据 目录');
  const generalFile = join(home, configPaths('general').file);
  mkdirSync(dirname(generalFile), { recursive: true });
  writeFileSync(generalFile, `${JSON.stringify({ version: 1, language: 'zh-CN' })}\n`);
  return { appName, installedApp, home };
}

/** 从现在起记下页面控制台里的错误和没接住的异常。 */
function recordPageErrors(page: Page): () => readonly string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === ERROR_MESSAGE) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return () => errors;
}

/** 从现在起记下页面发出的请求地址。 */
function recordRequests(page: Page): () => readonly string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return () => urls;
}

function settingsGearOf(page: Page): Locator {
  return page
    .getByRole('toolbar', { name: '浮岛' })
    .getByRole('button', { name: '设置', exact: true });
}

/**
 * 0 个插件：空画布正中写「还没有装插件」；在画布左上那一块右键新增一张空白卡（正中是那句话和它的按钮），核它写「还没有插件
 * 提供卡片」；点卡上的「去装插件」打开设置的「界面插件」页。回那张卡。
 */
async function opensWithoutPlugins(page: Page): Promise<Locator> {
  step(
    '0 个插件：浮岛和画布在，空画布正中写「还没有装插件」；空白卡写「还没有插件提供卡片」，「去装插件」打开设置的「界面插件」页',
  );
  await settingsGearOf(page).waitFor({ timeout: STARTUP_TIMEOUT_MS });
  const canvasArea = page.locator('[data-canvas-area]');
  await canvasArea.getByText('还没有装插件').waitFor();
  check(true, '空画布正中写「还没有装插件」');
  const box = await canvasArea.boundingBox();
  if (box === null) {
    throw new Error('画布区没画出来');
  }
  const upperLeft = { x: box.x + box.width * QUARTER, y: box.y + box.height * QUARTER };
  await page.mouse.click(upperLeft.x, upperLeft.y, { button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: '新增卡片', exact: true }).click();
  const card = page.locator('[data-card-id]').first();
  await card.getByText('还没有插件提供卡片').waitFor();
  check(true, '空白卡写「还没有插件提供卡片」');
  await card.getByRole('button', { name: '去装插件' }).click();
  const pluginsPage = page
    .getByRole('navigation', { name: '设置的目录' })
    .getByRole('button')
    .filter({ has: page.getByText('界面插件', { exact: true }) });
  await pluginsPage.waitFor();
  check(
    (await pluginsPage.getAttribute('aria-current')) === 'page',
    '「去装插件」打开的是设置的「界面插件」页',
  );
  return card;
}

/** 在「界面插件」页的市场里装回声卡：确认那一步写要一起装回声服务；装上不重启。关掉设置回画布。 */
async function installsEchoCard(page: Page, home: string): Promise<void> {
  step('在「界面插件」页的市场里装回声卡：要一起装回声服务，装上不重启，装进带中文和空格的插件仓');
  const settings = page.getByRole('region', { name: '设置' });
  await settings.getByRole('button', { name: '插件市场' }).click();
  const echoCard = settings.getByRole('button', { name: '回声卡', exact: true });
  await echoCard.getByRole('button', { name: '安装' }).click();
  await settings.getByText('要一起装').waitFor();
  await settings.getByRole('button', { name: '安装', exact: true }).last().click();
  await settings.getByText('已经生效 · 没有重启软件').waitFor();
  const store = join(home, 'plugins', 'store');
  check(
    existsSync(join(store, ECHO_CARD, PLUGIN_VERSION)) &&
      existsSync(join(store, ECHO_SERVICE, PLUGIN_VERSION)),
    '两个回声夹具都装进了数据目录（带中文和空格）里的插件仓',
  );
  // Esc 收起装完的那张步骤卡（设置还开着），再点齿轮关掉设置回画布
  await page.keyboard.press('Escape');
  await settingsGearOf(page).click();
  await settings.waitFor({ state: 'hidden' });
}

/** 刚才那张空白卡上选回声卡：前端部分经 `openatelier://app/plugins/…` 取到；发一句，回声回来。 */
async function usesEchoCard(card: Locator, requested: () => readonly string[]): Promise<void> {
  step('回到画布，空白卡上选回声卡：前端部分经 openatelier://app/plugins/ 取到，发一句回声回来');
  await card
    .getByRole('group', { name: '选一种卡片' })
    .getByRole('button', { name: '回声卡', exact: true })
    .click();
  const input = card.getByRole('textbox', { name: '要发的字' });
  await input.fill(ECHO_TEXT);
  await card.getByRole('button', { name: '发送' }).click();
  await card.getByText(`回来的：${ECHO_TEXT}`).waitFor();
  check(true, '回声回来了');
  const pluginFiles = requested().filter((url) => url.startsWith(ECHO_CARD_FILES));
  check(
    pluginFiles.length > 0,
    `回声卡的前端部分从 ${ECHO_CARD_FILES} 取的（${JSON.stringify(pluginFiles)}）`,
  );
}

async function walkThrough(page: Page, home: string): Promise<void> {
  const requested = recordRequests(page);
  const card = await opensWithoutPlugins(page);
  await installsEchoCard(page, home);
  await usesEchoCard(card, requested);
}

/** 没过：页面截一张图放本机缓存目录（不入库），打出页面上的字和 host 日志的末尾，好看清卡在哪。 */
async function keepScene(page: Page, home: string): Promise<void> {
  const shot = join(
    cacheDir('plugin-package'),
    `${new Date().toISOString().replaceAll(':', '-')}.png`,
  );
  await page.screenshot({ path: shot });
  const text: unknown = await page.evaluate('document.body.innerText');
  console.log(`\n没过时的页面：${shot}\n${String(text).slice(0, SCENE_TEXT_LENGTH)}`);
  const hostLog = join(home, 'logs', 'host.log');
  const logText = existsSync(hostLog) ? readFileSync(hostLog, 'utf8') : '（没有 host 日志）';
  console.log(`\nhost 日志的末尾：\n${logText.slice(-SCENE_TEXT_LENGTH)}`);
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'oa-pp-'));
  try {
    step(`现生成一套一次性钥匙，打测试包 ${APP_VERSION}（空壳，一个插件都不带）`);
    const keys = writeTestKeys(join(root, 'keys'));
    const { app } = packageTestApp({
      repository: REPOSITORY,
      keys,
      version: APP_VERSION,
      out: join(root, 'build'),
      seeds: 'without',
    });
    step('两个回声夹具用这套钥匙签好，发到假插件市场');
    const market = await publishEchoPlugins(root, readFileSync(keys.indexKeyFile, 'utf8'));
    try {
      const installed = installApp(root, app);
      launchTestApp(installed, { [TEST_HOOK_VARIABLES.updateBaseUrl]: market.baseUrl });
      const page = await connectAppPage(installed.home);
      // 从头记错误：接上以后整页重新加载一次，启动那一段的错误也记得到
      page.setDefaultTimeout(STEP_TIMEOUT_MS);
      const errors = recordPageErrors(page);
      await page.reload();
      await waitUntilReady(page);
      await walkThrough(page, installed.home).catch(async (error: unknown) => {
        // 留现场本身出错（页面已经崩了、截不了图）只记一行，抛的还是原来的错
        await keepScene(page, installed.home).catch((sceneError: unknown) => {
          console.log(`没能留下现场：${String(sceneError)}`);
        });
        throw error;
      });
      check(errors().length === 0, `页面没有报错（${JSON.stringify(errors())}）`);
      // 打包的 host 用的是这台电脑真的废纸篓：这一趟不卸载、不撤回，一样东西都不该往那儿挪
      const trashPending = join(installed.home, 'plugins', 'trash-pending');
      check(!existsSync(trashPending), '没有要挪进废纸篓的东西（插件仓里没有 trash-pending）');
      console.log('\n全部通过');
    } finally {
      await market.close();
    }
  } finally {
    await discardScratch(root);
  }
}

await runWithMachineLock('test:plugin-package', run);
