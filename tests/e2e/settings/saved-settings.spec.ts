// 设置里改的东西真的存进配置文件、马上生效、重新打开还在（需求 0052）：接真 host 进程，数据目录是临时的
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { connectHost, HOST_START_TIMEOUT_MS, startPickerHost } from '../file-picker/picker-page.ts';
import { SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

// 手改存盘后 1 秒内生效（需求 0050）
const FILE_CHANGE_WAIT = { timeout: 1000 };
const NEXT_CARD = '下一张卡';

let host: HostProcess;

test.beforeEach(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  host = await startPickerHost();
});

test.afterEach(async () => {
  await host.stop();
});

function configFile(category: string): string {
  return join(host.home, 'config', `${category}.json`);
}

async function writeConfig(category: string, text: string): Promise<void> {
  await mkdir(join(host.home, 'config'), { recursive: true });
  await writeFile(configFile(category), text);
}

async function readConfig(category: string): Promise<unknown> {
  return JSON.parse(await readFile(configFile(category), 'utf8'));
}

/** 接上 host、打开设置。 */
async function openConnectedSettings(page: Page): Promise<SettingsUnderTest> {
  await connectHost(page, host);
  const settings = new SettingsUnderTest(page);
  await settings.railButton.click(WITHOUT_SCROLLING);
  await expect(settings.region).toBeVisible();
  return settings;
}

test('换语言：整个界面马上换，存进配置文件；重新打开从第一眼就是它，连上后台之前也是', async ({
  page,
}) => {
  const settings = await openConnectedSettings(page);
  const html = page.locator('html');
  await settings.choose('语言', 'English');
  await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible();
  await expect(html).toHaveAttribute('lang', 'en');
  expect(await readConfig('general')).toMatchObject({ version: 1, language: 'en' });

  // 重新打开，还没接上 host：用的是上次留在本地的
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(html).toHaveAttribute('lang', 'en');

  await connectHost(page, host);
  await writeConfig('general', '{\n  // 还是用中文\n  "language": "zh-CN"\n}\n');
  await expect(html).toHaveAttribute('lang', 'zh-CN', FILE_CHANGE_WAIT);
});

test('打开时显示第一张画布：下次打开从它开始', async ({ page }) => {
  const settings = await openConnectedSettings(page);
  const { workbench } = settings;
  await workbench.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
  const { canvases } = await workbench.canvasList();
  await settings.choose('打开时显示', '第一张画布');
  await expect(settings.optionButton('打开时显示')).toContainText('第一张画布');
  await connectHost(page, host);
  expect((await workbench.canvasList()).activeCanvasId).toBe(canvases[0]?.id);
});

test('改快捷键：两个开着的页面马上都认新键，注释还在，重新打开还是新键', async ({
  page,
  context,
}) => {
  await writeConfig('keybindings', '{\n  // 我的快捷键\n  "version": 1\n}\n');
  const settings = await openConnectedSettings(page);
  const otherPage = await context.newPage();
  const otherSettings = await openConnectedSettings(otherPage);
  await page.bringToFront();

  const editor = await settings.editShortcut('外壳', NEXT_CARD);
  await settings.record(editor, 'Meta+j');
  await expect(editor.getByRole('button', { name: '去掉 ⌘J' })).toBeVisible();
  const text = await readFile(configFile('keybindings'), 'utf8');
  expect(text).toContain('// 我的快捷键');
  expect(text).toContain('"shell:nextCard"');

  await otherSettings.openShortcuts('外壳');
  await expect(otherSettings.shortcutRow('外壳', NEXT_CARD)).toContainText('⌘]⌘J');
  await page.keyboard.press('Meta+,');
  await expect(settings.region).toHaveCount(0);
  const left = await settings.workbench.placeCard('alice.demo-cards/note', {
    col: 0,
    row: 0,
    w: 8,
    h: 8,
  });
  const right = await settings.workbench.placeCard('alice.demo-cards/note', {
    col: 8,
    row: 0,
    w: 8,
    h: 8,
  });
  await settings.workbench.card(left.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
  await page.keyboard.press('Meta+j');
  await expect(settings.workbench.card(right.cardId)).toBeFocused();

  await connectHost(page, host);
  await settings.railButton.click(WITHOUT_SCROLLING);
  await settings.openShortcuts('外壳');
  await expect(settings.shortcutRow('外壳', NEXT_CARD)).toContainText('⌘]⌘J');
});

test('录的时候按全屏键：不进全屏，说它给不了别人', async ({ page }) => {
  const settings = await openConnectedSettings(page);
  const editor = await settings.editShortcut('外壳', NEXT_CARD);
  await settings.record(editor, 'Meta+Enter');
  await expect(editor.getByRole('alert')).toContainText('⌘↩ 是全屏键，别的快捷键盖不住它。');
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test('手改写错了：顶上写着文件和第几行，照旧用原来的键，这时改不了；改好了就没了', async ({
  page,
}) => {
  await writeConfig('keybindings', '{ "overrides": { "mac": { "shell:nextCard": ["Meta+J"] } } }');
  const settings = await openConnectedSettings(page);
  const editor = await settings.editShortcut('外壳', NEXT_CARD);
  const row = settings.shortcutRow('外壳', NEXT_CARD);
  await expect(row).toContainText('⌘J');
  await writeConfig('keybindings', '{\n  "overrides": {\n}');
  // 表上面说配置文件写错的那一条；改键没存成的提示在展开的那一段里，不算
  const problems = settings
    .card('外壳')
    .getByRole('alert')
    .filter({ hasText: configFile('keybindings') });
  await expect(problems).toContainText(configFile('keybindings'));
  await expect(problems).toContainText('第 3 行第');
  await expect(row).toContainText('⌘J');
  await settings.record(editor, 'Meta+k');
  await expect(editor.getByRole('alert')).toContainText('配置文件现在改不了，没改成。');

  await writeConfig('keybindings', '{}');
  await expect(problems).toHaveCount(0);
  await expect(row).toContainText('⌘]');
});

test('没连上后台：值不变，说一句为什么', async ({ page }) => {
  const settings = new SettingsUnderTest(page);
  await settings.open();
  await settings.choose('语言', 'English');
  await expect(settings.card('通用').getByRole('alert')).toContainText('没连上后台，没改成。');
  await expect(settings.optionButton('语言')).toContainText('跟随系统');
});
