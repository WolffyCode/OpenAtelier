import { expect, test, type ElectronApplication } from '@playwright/test';
import { appMenuMessages } from '../../apps/desktop/src/app-menu-text.ts';
import { menuLocaleOf } from '../../apps/desktop/src/app-menu.ts';
import { WITHOUT_SCROLLING } from '../e2e/canvas-shell/workbench-page.ts';
import { DesktopUnderTest } from './desktop-app.ts';
import { press } from './key-presses.ts';

// 需求 0227：主进程自己建的应用菜单，和页面经 preload 让主进程在访达里显示应用、打开 release 页面。
// 「回到上一个版本…」要弹系统对话框，自动测试不点它（不在主人屏幕上弹窗）；它的内容由 app-menu.ts 的纯函数出，单测核过。
const desktop = new DesktopUnderTest();
const RELEASES_PAGE = 'https://github.com/WolffyCode/OpenAtelier/releases';
// 拉起 host，机器忙时要十几秒
const HOST_WAIT = { timeout: 60_000 };

declare global {
  // 用例在主进程里记 shell 被调了什么
  var shellCalls: string[] | undefined;
}

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

interface MenuShape {
  readonly groups: readonly string[];
  readonly groupLabels: readonly string[];
  readonly systemLanguages: readonly string[];
  readonly appItems: readonly {
    readonly id: string;
    readonly label: string;
    readonly isEnabled: boolean;
  }[];
}

/** 此刻的应用菜单：有哪几组、应用那一组里各项。菜单是读完「上一个版本」以后才建的，可能还没换上。 */
function menuOf(app: ElectronApplication): Promise<MenuShape> {
  return app.evaluate(({ app: electronApp, Menu }) => {
    const items = Menu.getApplicationMenu()?.items ?? [];
    return {
      groups: items.map((item) => (item.role ?? item.label).toLowerCase()),
      groupLabels: items.slice(1).map((item) => item.label),
      systemLanguages: electronApp.getPreferredSystemLanguages(),
      appItems: (items[0]?.submenu?.items ?? []).map((item) => ({
        id: item.id,
        label: item.label,
        isEnabled: item.enabled,
      })),
    };
  });
}

/**
 * 把主进程的 shell 换成只记下调了什么：真调会打开浏览器、弹访达。换完先核真换上了，换不上就不往下走，免得真打开。
 */
async function recordShellCalls(app: ElectronApplication): Promise<() => Promise<string[]>> {
  const isReplaced = await app.evaluate(({ shell }) => {
    const calls: string[] = [];
    globalThis.shellCalls = calls;
    const showItemInFolder = (path: string): void => {
      calls.push(`showItemInFolder:${path}`);
    };
    const openExternal = (url: string): Promise<void> => {
      calls.push(`openExternal:${url}`);
      return Promise.resolve();
    };
    const openPath = (path: string): Promise<string> => {
      calls.push(`openPath:${path}`);
      return Promise.resolve('');
    };
    Object.assign(shell, { showItemInFolder, openExternal, openPath });
    return (
      shell.showItemInFolder === showItemInFolder &&
      shell.openExternal === openExternal &&
      shell.openPath === openPath
    );
  });
  if (!isReplaced) {
    throw new Error('换不掉主进程的 shell，不往下测，免得真打开浏览器和访达');
  }
  return () => app.evaluate(() => [...(globalThis.shellCalls ?? [])]);
}

test('应用菜单：应用、编辑、显示、窗口四组；关于下面是检查更新和回到上一个版本，开发版没有上一个所以是灰的', async () => {
  const { app } = await desktop.launch();
  await expect
    .poll(async () => (await menuOf(app)).appItems.some((item) => item.id === 'check-for-updates'))
    .toBe(true);
  const menu = await menuOf(app);
  expect(menu.groups).toEqual(['appmenu', 'editmenu', 'viewmenu', 'windowmenu']);
  // 系统自带的几组也跟这台电脑的系统语言，不跟「检查更新…」中英混排
  const text = appMenuMessages.pick(menuLocaleOf(menu.systemLanguages));
  expect(menu.groupLabels).toEqual([text.edit, text.view, text.window]);
  const updateItems = menu.appItems.filter((item) => item.id !== '');
  expect(updateItems.map((item) => [item.id, item.isEnabled])).toEqual(
    expect.arrayContaining([
      ['check-for-updates', true],
      ['swap-back', false],
    ]),
  );
  const ids = menu.appItems.map((item) => item.id);
  expect(ids.indexOf('swap-back')).toBe(ids.indexOf('check-for-updates') + 1);
  await desktop.quit(app);
});

test('点「检查更新…」：设置开到「系统 › 关于」并查一次，开发版写不检查的原因（host 推来的真状态；需求 0288）', async () => {
  const { app, window } = await desktop.launch();
  await expect
    .poll(async () => (await menuOf(app)).appItems.some((item) => item.id === 'check-for-updates'))
    .toBe(true);
  await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('check-for-updates');
    if (item === null || item === undefined) {
      throw new Error('菜单里没有「检查更新…」');
    }
    // 菜单项自己的 click（Electron 里是箭头函数，拿出来调一样），跟在菜单里点它走同一段；不是页面元素，不涉及滚动
    const activate = item.click;
    activate();
  });
  // 设置一次只露一层（需求 0270），读屏是 group，名字是页名
  const about = window
    .getByRole('region', { name: '设置' })
    .getByRole('group', { name: '关于', exact: true });
  await expect(about).toBeVisible();
  await expect(about.locator('[data-update-action="check"]')).toBeVisible();
  await expect(about.getByText(/^不检查更新：/)).toBeVisible();
  await desktop.quit(app);
});

test('页面让主进程在访达里显示应用、打开 release 页面：显示哪个包、开哪个地址都由主进程定', async () => {
  const { app, window } = await desktop.launch();
  const shellCalls = await recordShellCalls(app);
  // 页面硬塞路径和地址进来也不认：preload 不往主进程传参数，显示哪个包、开哪个地址只由主进程定
  await window.evaluate(() => {
    const bridge = globalThis.openatelierAppUpdate;
    if (bridge === undefined) {
      throw new Error('页面里没有 openatelierAppUpdate');
    }
    Reflect.apply(Reflect.get(bridge, 'revealApp'), bridge, ['/etc']);
    Reflect.apply(Reflect.get(bridge, 'openReleasesPage'), bridge, ['https://example.com']);
  });
  await expect.poll(shellCalls).toHaveLength(2);
  const [reveal, open] = await shellCalls();
  expect(reveal).toMatch(/^showItemInFolder:.+\.app$/);
  expect(reveal).not.toContain('/etc');
  expect(open).toBe(`openExternal:${RELEASES_PAGE}`);
  await desktop.quit(app);
});

test('「主机 › 概览」的「在访达中显示」：主进程打开它拉起 host 时的数据目录本身，页面塞的路径不认（需求 0288，一审 S5）', async () => {
  const { app, window } = await desktop.launch();
  const shellCalls = await recordShellCalls(app);
  await press(app, { keyCode: ',', modifiers: ['meta'] });
  const settings = window.getByRole('region', { name: '设置' });
  await settings
    .getByRole('navigation', { name: '设置的目录' })
    .getByRole('button')
    .filter({ has: window.getByText('概览', { exact: true }) })
    .click(WITHOUT_SCROLLING);
  // 拉起 host 要等一会儿，按钮跟着本机连上才出
  await settings
    .getByRole('button', { name: '在访达中显示' })
    .click({ ...WITHOUT_SCROLLING, ...HOST_WAIT });
  await expect.poll(shellCalls).toEqual([`openPath:${desktop.home}`]);
  // 页面硬塞路径也不认：preload 不往主进程传参数
  await window.evaluate(() => {
    const bridge = globalThis.openatelierLocalHost;
    if (bridge?.revealDataDirectory === undefined) {
      throw new Error('页面里没有 openatelierLocalHost.revealDataDirectory');
    }
    Reflect.apply(bridge.revealDataDirectory, bridge, ['/etc']);
  });
  await expect.poll(shellCalls).toEqual([`openPath:${desktop.home}`, `openPath:${desktop.home}`]);
  await desktop.quit(app);
});
