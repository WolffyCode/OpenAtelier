// Mac 客户端里改设置（需求 0052、0270）：真的客户端拉起真的 host，配置写在这条用例的 OPENATELIER_HOME 里
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { clickInView, WITHOUT_SCROLLING } from '../e2e/canvas-shell/workbench-page.ts';
import { DesktopUnderTest } from './desktop-app.ts';
import { interceptionsOf, press } from './key-presses.ts';

const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

// 拉起 host，机器忙时要十几秒
const HOST_WAIT = { timeout: 60_000 };
const COMMAND_ENTER = { key: 'Enter', code: 'Enter', held: ['meta'] } as const;
const BACKSPACE = { keyCode: 'Backspace', modifiers: [] } as const;
const CONTROL_COMMAND_J = { key: 'j', code: 'KeyJ', held: ['meta', 'control'] } as const;

function configFile(category: string): string {
  return join(desktop.home, 'config', `${category}.json`);
}

// 设置一次只露一层（需求 0270）：读屏是 group，名字是页名或内容的标题
function layerOf(window: Page, title: string): Locator {
  return window
    .getByRole('region', { name: '设置', exact: true })
    .getByRole('group', { name: title, exact: true });
}

// 左栏「设置的目录」里的一页
function navItemOf(window: Page, title: string): Locator {
  return window
    .getByRole('navigation', { name: '设置的目录' })
    .getByRole('button')
    .filter({ has: window.getByText(title, { exact: true }) });
}

/** 启动客户端，等它连上 host、按配置换成中文（测试机的系统语言说不准），打开设置。 */
async function launchInChinese(): Promise<{ app: ElectronApplication; window: Page }> {
  await mkdir(join(desktop.home, 'config'), { recursive: true });
  await writeFile(configFile('general'), '{ "language": "zh-CN" }');
  const launched = await desktop.launchWithTestHook();
  await expect
    .poll(
      () => launched.window.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state),
      HOST_WAIT,
    )
    .toBe('online');
  await expect(launched.window.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await press(launched.app, { keyCode: ',', modifiers: ['meta'] });
  // 第一次打开落在系统组的总览页
  await expect(launched.window.locator('[data-settings-overview="system"]')).toBeVisible();
  return launched;
}

// 「快捷键」里一条的键帽那一组（需求 0292：只有一层）：字是它的几个键，几个之间写「或」
function shortcutKeysOf(window: Page, title: string): Locator {
  return layerOf(window, '快捷键').getByRole('group', { name: `「${title}」的键` });
}

// 在键帽上原地改（需求 0292）：点 `key` 那个键帽换掉它，不给是点「＋」再加一个；等蓝框出来。窗口是 Electron 默认的
// 800×600，行跟着界面字号变高（需求 0103），要点的键帽不一定在窗口里，所以先滚到再点
async function editShellShortcut(window: Page, title: string, key?: string): Promise<void> {
  await clickInView(navItemOf(window, '快捷键'));
  const keys = shortcutKeysOf(window, title);
  const name = key === undefined ? `给「${title}」再加一个键` : `改「${title}」的 ${key}`;
  await clickInView(keys.getByRole('button', { name, exact: true }));
  await expect(keys.getByText('按下新的组合键')).toBeVisible();
}

test('换成英文：界面马上换，重新打开从第一眼就是英文', async () => {
  const { app, window } = await launchInChinese();
  await clickInView(navItemOf(window, '通用'));
  await layerOf(window, '通用').getByRole('button', { name: '语言' }).click(WITHOUT_SCROLLING);
  await window.getByRole('menuitemcheckbox', { name: 'English' }).click(WITHOUT_SCROLLING);
  await expect(window.locator('html')).toHaveAttribute('lang', 'en');
  await expect(window.getByRole('region', { name: 'Settings', exact: true })).toBeVisible();
  expect(await readFile(configFile('general'), 'utf8')).toContain('"en"');
  await desktop.quit(app);

  const { app: reopened, window: reopenedWindow } = await desktop.launch();
  expect(await reopenedWindow.locator('html').getAttribute('lang')).toBe('en');
  await desktop.quit(reopened);
});

test('改全屏键：主进程马上认新的、不认旧的；录的时候主进程先放开；重新打开还是新的', async () => {
  const { app, window } = await launchInChinese();
  await editShellShortcut(window, '全屏');
  await expect
    .poll(async () => (await interceptionsOf(app, [COMMAND_ENTER])).prevented)
    .toEqual([false]);
  await press(app, { keyCode: 'J', modifiers: ['meta', 'control'] });
  const keys = shortcutKeysOf(window, '全屏');
  await expect(keys).toContainText('⌘↩或⌃⌘F或⌃⌘J');
  // 点键帽、按 ⌫ 去掉这个键
  await editShellShortcut(window, '全屏', '⌘↩');
  await press(app, BACKSPACE);
  await editShellShortcut(window, '全屏', '⌃⌘F');
  await press(app, BACKSPACE);
  await expect(keys).toHaveText('⌃⌘J');
  const pressed = [COMMAND_ENTER, CONTROL_COMMAND_J];
  await expect
    .poll(async () => (await interceptionsOf(app, pressed)).prevented)
    .toEqual([false, true]);
  await desktop.quit(app);

  const { app: reopened } = await desktop.launch();
  await expect
    .poll(async () => (await interceptionsOf(reopened, pressed)).prevented)
    .toEqual([false, true]);
  await desktop.quit(reopened);
});

test('关页签的键去掉以后按 ⌘W：窗口还在', async () => {
  const { app, window } = await launchInChinese();
  await editShellShortcut(window, '关页签', '⌘W');
  await press(app, BACKSPACE);
  await expect(shortcutKeysOf(window, '关页签')).toHaveText('不用');
  // Esc 一层层退（需求 0270）：快捷键只有一层，先回到系统组的总览页，再离开设置
  await window.keyboard.press('Escape');
  await expect(window.locator('[data-settings-overview="system"]')).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(window.getByRole('region', { name: '设置', exact: true })).toHaveCount(0);
  await press(app, { keyCode: 'W', modifiers: ['meta'] });
  // 窗口要是会关，上一下按键之后主进程已经在关了；再按一次 ⌘, 页面还应声，就是没关
  await press(app, { keyCode: ',', modifiers: ['meta'] });
  await expect(window.getByRole('region', { name: '设置', exact: true })).toBeVisible();
  await desktop.quit(app);
});
