// 设置「外观」页签（需求 0104）：在页签里改的真的存进 appearance.json、整页马上跟着变；手改文件页签跟着变。
// 接真 host 进程，数据目录是临时的
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { connectHost, HOST_START_TIMEOUT_MS, startPickerHost } from '../file-picker/picker-page.ts';
import { configFileOf, writeConfigFile } from './config-files.ts';
import { SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

// 手改存盘后 1 秒内生效（需求 0050）
const FILE_CHANGE_WAIT = { timeout: 1000 };
const LIGHT_THEME_ID = 'openatelier.core/light';
// 两套内置主题的外框色（body 的底色），算出来的 rgb 写法
const LIGHT_CHROME = 'rgb(246, 248, 250)';
const DARK_CHROME = 'rgb(33, 37, 43)';

let host: HostProcess;

test.beforeEach(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  host = await startPickerHost();
});

test.afterEach(async () => {
  await host.stop();
});

async function readAppearance(): Promise<unknown> {
  return JSON.parse(await readFile(configFileOf(host, 'appearance'), 'utf8'));
}

/** 接上 host、打开设置的「外观」页签，返回那张卡。 */
async function openAppearance(page: Page): Promise<{ settings: SettingsUnderTest; tab: Locator }> {
  await connectHost(page, host);
  const settings = new SettingsUnderTest(page);
  await settings.railButton.click(WITHOUT_SCROLLING);
  await expect(settings.region).toBeVisible();
  await settings.selectTab('外观');
  const tab = settings.card('外观');
  await expect(tab).toBeVisible();
  return { settings, tab };
}

/** 外观页签里的一行，按它写出的配置名找。 */
function rowOf(tab: Locator, item: string): Locator {
  const configKey = tab.page().getByText(`appearance.${item}`, { exact: true });
  return tab.locator('[data-settings-row]').filter({ has: configKey });
}

function bodyBackground(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

/** 一个颜色令牌在这一页现在算出来是什么（rgb 写法），跟取到的样式比。 */
function tokenColor(page: Page, name: string): Promise<string> {
  return page.evaluate((token) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.backgroundColor = `var(${token})`;
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return value;
  }, name);
}

function colorsOf(target: Locator): Promise<{ background: string; text: string }> {
  return target.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, text: style.color };
  });
}

function rootToken(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

test('点浅色：整页马上换成浅色，存进 appearance.json；点回深色从文件里去掉', async ({ page }) => {
  const { settings, tab } = await openAppearance(page);
  await expect.poll(() => bodyBackground(page)).toBe(DARK_CHROME);
  await tab.getByRole('radio', { name: /^浅色/ }).click(WITHOUT_SCROLLING);
  await expect.poll(() => bodyBackground(page)).toBe(LIGHT_CHROME);
  await expect(tab.getByRole('radio', { name: /^浅色/ })).toHaveAttribute('aria-checked', 'true');
  expect(await readAppearance()).toMatchObject({ version: 1, theme: LIGHT_THEME_ID });

  await tab.getByRole('radio', { name: /^深色/ }).click(WITHOUT_SCROLLING);
  await expect.poll(() => bodyBackground(page)).toBe(DARK_CHROME);
  expect(await readAppearance()).not.toHaveProperty('theme');
  expect(await settings.workbench.errors()).toEqual([]);
});

test('界面字号加一号、选代码字体、敲一串界面字体：都存进文件，令牌跟着变', async ({ page }) => {
  const { settings, tab } = await openAppearance(page);
  await expect.poll(() => rootToken(page, '--oa-text-base')).toBe('16px');
  await rowOf(tab, 'uiFontSize').getByRole('button', { name: '大一号' }).click(WITHOUT_SCROLLING);
  await expect.poll(() => rootToken(page, '--oa-text-base')).toBe('17px');
  await expect(rowOf(tab, 'uiFontSize')).toContainText('现在小字 13 / 15、正文 17、标题 19');

  const codeFont = tab.getByRole('combobox', { name: '代码字体' });
  await settings.workbench.focusWithoutScrolling(codeFont);
  await page.keyboard.press('ArrowDown');
  await page.getByRole('option', { name: /^Menlo/ }).click(WITHOUT_SCROLLING);
  await expect.poll(() => rootToken(page, '--oa-font-code')).toMatch(/^Menlo, Monaco/);

  const uiFont = tab.getByRole('combobox', { name: '界面字体' });
  await settings.workbench.focusWithoutScrolling(uiFont);
  await page.keyboard.type("'Avenir Next', Inter;");
  await expect(page.getByRole('option', { name: /^'Avenir Next', Inter/ })).toContainText(
    '回车用这一串',
  );
  await page.keyboard.press('Enter');
  // WebKit 读回来时把引号规范成双引号
  await expect.poll(() => rootToken(page, '--oa-font-ui')).toMatch(/^['"]Avenir Next['"], Inter, /);
  expect(await readAppearance()).toMatchObject({
    uiFontSize: 17,
    codeFont: 'Menlo',
    uiFont: "'Avenir Next', Inter",
  });
  await expect(rowOf(tab, 'codeFont')).toContainText('改过');
});

test('在下拉框和缩略图上按方向键、Esc：归它们自己，设置页不拿去换焦点、不退出', async ({
  page,
}) => {
  const { settings, tab } = await openAppearance(page);
  const codeFont = tab.getByRole('combobox', { name: '代码字体' });
  await settings.workbench.focusWithoutScrolling(codeFont);
  await page.keyboard.type('Fira');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(codeFont).toBeFocused();
  await expect(page.getByRole('listbox', { name: '代码字体' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox', { name: '代码字体' })).toHaveCount(0);
  await expect(codeFont).toHaveValue('Fira');
  await page.keyboard.press('Escape');
  await expect(codeFont).toHaveValue('');
  await expect(codeFont).toBeFocused();
  await expect(settings.tab('外观')).toHaveAttribute('aria-current', 'true');

  const dark = tab.getByRole('radio', { name: /^深色/ });
  await settings.workbench.focusWithoutScrolling(dark);
  await page.keyboard.press('ArrowRight');
  await expect(tab.getByRole('radio', { name: /^跟随系统/ })).toBeFocused();
  await expect(tab.getByRole('radio', { name: /^跟随系统/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('ArrowLeft');
  await expect(dark).toBeFocused();
  await expect.poll(() => readAppearance()).not.toHaveProperty('theme');
});

test('浅色下字体下拉框：弹层是浅色的菜单底，键盘高亮那一行是浅色的选中底和字', async ({ page }) => {
  const { settings, tab } = await openAppearance(page);
  await tab.getByRole('radio', { name: /^浅色/ }).click(WITHOUT_SCROLLING);
  await expect.poll(() => bodyBackground(page)).toBe(LIGHT_CHROME);
  const codeFont = tab.getByRole('combobox', { name: '代码字体' });
  await settings.workbench.focusWithoutScrolling(codeFont);
  await page.keyboard.press('ArrowDown');
  const list = page.getByRole('listbox', { name: '代码字体' });
  await expect(list).toBeVisible();
  const hot = list.locator('[data-hot="true"]');
  await expect(hot).toHaveCount(1);
  expect((await colorsOf(list)).background).toBe(await tokenColor(page, '--oa-menu'));
  expect(await colorsOf(hot)).toEqual({
    background: await tokenColor(page, '--oa-select'),
    text: await tokenColor(page, '--oa-on-select'),
  });
});

test('手改 appearance.json：页签跟着变；写错的顶上说出文件和第几行，那一项先用默认', async ({
  page,
}) => {
  const { tab } = await openAppearance(page);
  await writeConfigFile(
    host,
    'appearance',
    '{\n  "theme": "system",\n  "contentFontSize": 18\n}\n',
  );
  await expect(tab.getByRole('textbox', { name: '内容字号' })).toHaveValue('18', FILE_CHANGE_WAIT);
  await expect(tab.getByRole('radio', { name: /^跟随系统/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  await writeConfigFile(host, 'appearance', '{\n  // 手改的\n  "uiFontSize": 30\n}\n');
  await expect(tab.getByRole('alert').filter({ hasText: 'appearance.json' })).toContainText(
    '第 3 行的 uiFontSize 写得不对，当没写。',
    FILE_CHANGE_WAIT,
  );
  await expect(rowOf(tab, 'uiFontSize')).toContainText('文件里写错了');
  await expect(tab.getByRole('textbox', { name: '界面字号' })).toHaveValue('16');
});

test('搜「内容字号」：右边写着现在的值；回车跳到外观页签那一行', async ({ page }) => {
  const { settings } = await openAppearance(page);
  await settings.selectTab('通用');
  await settings.workbench.focusWithoutScrolling(settings.searchBox);
  await page.keyboard.type('内容字号');
  const results = settings.card('搜索结果').getByRole('row').filter({ hasText: '内容字号' });
  await expect(results).toContainText('外观 › 字体');
  await expect(results).toContainText('14px');
  await page.keyboard.press('Enter');
  await expect(settings.tab('外观')).toHaveAttribute('aria-current', 'true');
  await expect(settings.card('外观').getByRole('textbox', { name: '内容字号' })).toBeInViewport();
});
