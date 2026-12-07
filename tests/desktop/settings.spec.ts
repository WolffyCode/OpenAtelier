// Mac 客户端里改设置（需求 0052）：真的客户端拉起真的 host，配置写在这条用例的 OPENATELIER_HOME 里
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../e2e/canvas-shell/workbench-page.ts';
import { DesktopUnderTest } from './desktop-app.ts';
import { interceptionsOf, press } from './key-presses.ts';

const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

// 拉起 host，机器忙时要十几秒
const HOST_WAIT = { timeout: 60_000 };
const COMMAND_ENTER = { key: 'Enter', code: 'Enter', held: ['meta'] } as const;
const CONTROL_COMMAND_J = { key: 'j', code: 'KeyJ', held: ['meta', 'control'] } as const;

function configFile(category: string): string {
  return join(desktop.home, 'config', `${category}.json`);
}

function cardOf(window: Page, title: string): Locator {
  return window
    .getByRole('region', { name: '设置' })
    .getByRole('group', { name: title, exact: true });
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
  await expect(cardOf(launched.window, '通用')).toBeVisible();
  return launched;
}

// 从速查点开外壳的表，在表里展开改这一条（需求 0081），返回展开的那一段
async function editShellShortcut(window: Page, title: string): Promise<Locator> {
  await window
    .getByRole('navigation', { name: '设置页签' })
    .getByRole('button', { name: '快捷键' })
    .click(WITHOUT_SCROLLING);
  await cardOf(window, '快捷键')
    .getByRole('button', { name: '外壳', exact: true })
    .click(WITHOUT_SCROLLING);
  await cardOf(window, '外壳')
    .getByRole('button', { name: `改「${title}」的键` })
    .click(WITHOUT_SCROLLING);
  const editor = cardOf(window, '外壳').getByRole('group', { name: `改「${title}」的键` });
  await expect(editor).toBeVisible();
  return editor;
}

test('换成英文：界面马上换，重新打开从第一眼就是英文', async () => {
  const { app, window } = await launchInChinese();
  await cardOf(window, '通用').getByRole('button', { name: '语言' }).click(WITHOUT_SCROLLING);
  await window.getByRole('menuitemcheckbox', { name: 'English' }).click(WITHOUT_SCROLLING);
  await expect(window.locator('html')).toHaveAttribute('lang', 'en');
  await expect(window.getByRole('region', { name: 'Settings' })).toBeVisible();
  expect(await readFile(configFile('general'), 'utf8')).toContain('"en"');
  await desktop.quit(app);

  const { app: reopened, window: reopenedWindow } = await desktop.launch();
  expect(await reopenedWindow.locator('html').getAttribute('lang')).toBe('en');
  await desktop.quit(reopened);
});

test('改全屏键：主进程马上认新的、不认旧的；录的时候主进程先放开；重新打开还是新的', async () => {
  const { app, window } = await launchInChinese();
  const editor = await editShellShortcut(window, '全屏');
  await editor.getByRole('button', { name: '再加一个键' }).click(WITHOUT_SCROLLING);
  await expect(editor.getByText('按下想用的键，Esc 取消')).toBeVisible();
  await expect
    .poll(async () => (await interceptionsOf(app, [COMMAND_ENTER])).prevented)
    .toEqual([false]);
  await press(app, { keyCode: 'J', modifiers: ['meta', 'control'] });
  await expect(editor.getByRole('button', { name: '去掉 ⌃⌘J' })).toBeVisible();
  await editor.getByRole('button', { name: '去掉 ⌘↩' }).click(WITHOUT_SCROLLING);
  await editor.getByRole('button', { name: '去掉 ⌃⌘F' }).click(WITHOUT_SCROLLING);
  const keys = [COMMAND_ENTER, CONTROL_COMMAND_J];
  await expect
    .poll(async () => (await interceptionsOf(app, keys)).prevented)
    .toEqual([false, true]);
  await desktop.quit(app);

  const { app: reopened } = await desktop.launch();
  await expect
    .poll(async () => (await interceptionsOf(reopened, keys)).prevented)
    .toEqual([false, true]);
  await desktop.quit(reopened);
});

test('关页签的键去掉以后按 ⌘W：窗口还在', async () => {
  const { app, window } = await launchInChinese();
  const editor = await editShellShortcut(window, '关页签');
  await editor.getByRole('button', { name: '去掉 ⌘W' }).click(WITHOUT_SCROLLING);
  await expect(editor.getByRole('button', { name: '设一个键' })).toBeVisible();
  // Esc 一层层退（需求 0081）：先收起改键，再收掉外壳的表，再离开设置
  await window.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await window.keyboard.press('Escape');
  await expect(cardOf(window, '外壳')).toHaveCount(0);
  await window.keyboard.press('Escape');
  await expect(window.getByRole('region', { name: '设置' })).toHaveCount(0);
  await press(app, { keyCode: 'W', modifiers: ['meta'] });
  // 窗口要是会关，上一下按键之后主进程已经在关了；再按一次 ⌘, 页面还应声，就是没关
  await press(app, { keyCode: ',', modifiers: ['meta'] });
  await expect(window.getByRole('region', { name: '设置' })).toBeVisible();
  await desktop.quit(app);
});
