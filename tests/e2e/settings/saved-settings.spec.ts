// 设置里改的东西真的存进配置文件、马上生效、重新打开还在（需求 0052）：接真 host 进程，数据目录是临时的
import { readFile } from 'node:fs/promises';
import type { HostProcess } from '@openatelier/testkit/node';
import { openConfigCard } from './config-card.ts';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { connectHost, expect, test, unplugLocalHost } from '@openatelier/testkit/e2e';
import { setUpSettingsHost } from './settings-host.ts';
import { configFileOf, FILE_CHANGE_WAIT, readConfigFile, writeConfigFile } from './config-files.ts';
import { openConnectedSettings } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

const NEXT_CARD = '下一张卡';

setUpSettingsHost();

let host: HostProcess;

test.beforeEach(({ testHost }) => {
  host = testHost;
});

test('换语言：整个界面马上换，存进配置文件；重新打开从第一眼就是它，连上后台之前也是', async ({
  page,
}) => {
  const settings = await openConnectedSettings(page, host);
  const html = page.locator('html');
  await settings.openPage('通用');
  await settings.choose('语言', 'English');
  await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible();
  await expect(html).toHaveAttribute('lang', 'en');
  expect(await readConfigFile(host, 'general')).toMatchObject({ version: 1, language: 'en' });

  // 重新打开，还没接上 host：用的是上次留在本地的
  unplugLocalHost(page.context());
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(html).toHaveAttribute('lang', 'en');

  await connectHost(page, host);
  await writeConfigFile(host, 'general', '{\n  // 还是用中文\n  "language": "zh-CN"\n}\n');
  await expect(html).toHaveAttribute('lang', 'zh-CN', FILE_CHANGE_WAIT);
});

test('打开时显示第一张画布：下次打开从它开始', async ({ page }) => {
  const settings = await openConnectedSettings(page, host);
  const { workbench } = settings;
  await workbench.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
  const { canvases } = await workbench.canvasList();
  await settings.openPage('通用');
  await settings.segment('打开时显示', '第一张画布').click(WITHOUT_SCROLLING);
  await expect(settings.segment('打开时显示', '第一张画布')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await connectHost(page, host);
  expect((await workbench.canvasList()).activeCanvasId).toBe(canvases[0]?.id);
});

test('改快捷键：两个开着的页面马上都认新键，注释还在，重新打开还是新键', async ({
  page,
  context,
}) => {
  await writeConfigFile(host, 'keybindings', '{\n  // 我的快捷键\n  "version": 1\n}\n');
  const settings = await openConnectedSettings(page, host);
  const otherPage = await context.newPage();
  const otherSettings = await openConnectedSettings(otherPage, host);
  await page.bringToFront();

  const editor = await settings.editShortcut('外壳', NEXT_CARD);
  await settings.record(editor, 'Meta+j');
  await expect(editor.getByRole('button', { name: '去掉 ⌘J' })).toBeVisible();
  const text = await readFile(configFileOf(host, 'keybindings'), 'utf8');
  expect(text).toContain('// 我的快捷键');
  expect(text).toContain('"shell:nextCard"');

  await otherSettings.openShortcuts('外壳');
  await expect(otherSettings.shortcutRow('外壳', NEXT_CARD)).toContainText('⌘]⌘J');
  await page.keyboard.press('Meta+,');
  await expect(settings.region).toHaveCount(0);
  const left = await settings.workbench.placeCard('alice.test-cards/note', {
    x: 0,
    y: 0,
    w: 308,
    h: 308,
  });
  const right = await settings.workbench.placeCard('alice.test-cards/note', {
    x: 320,
    y: 0,
    w: 308,
    h: 308,
  });
  await settings.workbench.card(left.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
  await page.keyboard.press('Meta+j');
  await expect(settings.workbench.card(right.cardId)).toBeFocused();

  await connectHost(page, host);
  await settings.gearButton.click(WITHOUT_SCROLLING);
  await settings.openShortcuts('外壳');
  await expect(settings.shortcutRow('外壳', NEXT_CARD)).toContainText('⌘]⌘J');
});

test('录的时候按全屏键：不进全屏，说它给不了别人', async ({ page }) => {
  const settings = await openConnectedSettings(page, host);
  const editor = await settings.editShortcut('外壳', NEXT_CARD);
  await settings.record(editor, 'Meta+Enter');
  await expect(editor.getByRole('alert')).toContainText('⌘↩ 是全屏键，别的快捷键盖不住它。');
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test('手改写错了：顶上写着文件和第几行，照旧用原来的键，这时改不了；改好了就没了', async ({
  page,
}) => {
  await writeConfigFile(
    host,
    'keybindings',
    '{ "overrides": { "mac": { "shell:nextCard": ["Meta+J"] } } }',
  );
  const settings = await openConnectedSettings(page, host);
  const editor = await settings.editShortcut('外壳', NEXT_CARD);
  const row = settings.shortcutRow('外壳', NEXT_CARD);
  await expect(row).toContainText('⌘J');
  await writeConfigFile(host, 'keybindings', '{\n  "overrides": {\n}');
  // 表上面说配置文件写错的那一条；改键没存成的提示在展开的那一段里，不算
  const problems = settings
    .layer('外壳')
    .getByRole('alert')
    .filter({ hasText: configFileOf(host, 'keybindings') });
  await expect(problems).toContainText(configFileOf(host, 'keybindings'));
  await expect(problems).toContainText('第 3 行第');
  await expect(row).toContainText('⌘J');
  await settings.record(editor, 'Meta+k');
  await expect(editor.getByRole('alert')).toContainText('配置文件现在改不了，没改成。');

  await writeConfigFile(host, 'keybindings', '{}');
  await expect(problems).toHaveCount(0);
  await expect(row).toContainText('⌘]');
});

test('开着设置时后台断了：值不变，说一句为什么', async ({ page }) => {
  // 设置是 host 上的插件（需求 0269）：先连上、开着设置，再停掉 host；断线时页面上起着的插件不动
  const settings = await openConnectedSettings(page, host);
  await settings.openPage('通用');
  await host.stop();
  await settings.choose('语言', 'English');
  await expect(settings.layer('通用').getByRole('alert')).toContainText('没连上后台，没改成。');
  await expect(settings.optionButton('语言')).toContainText('跟随系统');
});

test('插件设置开关落盘，重开读回，手改文件同步到页面（0109）', async ({ page }) => {
  const category = 'alice.config-toggle';
  await connectHost(page, host);
  const card = await openConfigCard(page);
  const toggle = card.getByRole('switch', { name: '配置开关' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click(WITHOUT_SCROLLING);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(await readConfigFile(host, category)).toEqual({
    $schema: '../../schemas/alice.config-toggle.schema.json',
    version: 1,
    isOn: true,
  });
  let newConnections = 0;
  page.on('websocket', () => {
    newConnections += 1;
  });
  await page.evaluate(() => localStorage.clear());
  await connectHost(page, host);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(newConnections).toBe(1);
  await writeConfigFile(host, category, '{\n  // 用户手改\n  "isOn": false\n}\n');
  await expect(toggle).toHaveAttribute('aria-checked', 'false', FILE_CHANGE_WAIT);
  expect(await page.evaluate(() => globalThis.openatelierTest?.errors())).toEqual([]);
});

test('第三方插件的配置组件不能写核心分类：被拒，general.json 原样不动', async ({ page }) => {
  const generalText = '{\n  // 第三方插件改不了\n}\n';
  await writeConfigFile(host, 'general', generalText);
  await connectHost(page, host);
  await openConfigCard(page);
  const code = await page.evaluate(async () => {
    const hook = globalThis.openatelierTest;
    const tab = hook
      ?.canvas()
      ?.cards.flatMap((card) => card.tabs)
      .find(
        (entry) => entry.kind === 'content' && entry.component === 'alice.config-toggle/config',
      );
    if (hook === undefined || tab === undefined) {
      throw new Error('没有配置夹具页签');
    }
    try {
      await hook.dispatchTab(tab.id, 'writeCoreConfig', {});
      return 'allowed';
    } catch (error) {
      return error instanceof Error && 'code' in error ? error.code : 'unexpected-error';
    }
  });
  expect(code).toBe('PERMISSION_DENIED');
  expect(await readFile(configFileOf(host, 'general'), 'utf8')).toBe(generalText);
});
