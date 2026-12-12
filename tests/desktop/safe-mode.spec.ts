import { WITHOUT_SCROLLING } from '@openatelier/testkit/e2e';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0267：带 --safe-mode 启动时 host 以安全模式起、页面先出安全模式页，菜单写「正常重新启动」；菜单的「插件恢复…」「设置…」
// 交给页面；页上的重新启动、打开日志文件夹交回主进程。按住 ⇧ 读不读得到要主人手验（测试里不读 ⇧），重开应用、打开文件夹都
// 换成只记下调了什么：真做会把应用重开到 Playwright 管不着的地方、在主人屏幕上弹访达
const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

declare global {
  // 用例在主进程里记重开、打开文件夹调了什么；换下来的原样留着，关应用前换回去
  var safeModeCalls: string[] | undefined;
  var safeModeOriginals: (() => void) | undefined;
}

/** 应用菜单里这一项此刻的标签；菜单读完上一个版本才建好，还没有时是 `undefined`。 */
function menuLabelOf(app: ElectronApplication, id: string): Promise<string | undefined> {
  return app.evaluate(
    ({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.label,
    id,
  );
}

/** 关应用前把换下来的重开应用、打开文件夹换回去：关应用要用真的退出。 */
async function quitRestored(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => globalThis.safeModeOriginals?.());
  await desktop.quit(app);
}

/** 点应用菜单里的这一项（调它自己的 click，跟在菜单里点同一段；不是页面元素）。 */
async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  await expect.poll(() => menuLabelOf(app, id)).toBeDefined();
  await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    if (item === null || item === undefined) {
      throw new Error(`菜单里没有 ${itemId}`);
    }
    const activate = item.click;
    activate();
  }, id);
}

/** 把主进程的重开应用、打开文件夹换成只记下来；换不上就不往下走，免得真重开、真弹访达。 */
async function recordSafeModeCalls(app: ElectronApplication): Promise<() => Promise<string[]>> {
  const isReplaced = await app.evaluate(({ app: electronApp, shell }) => {
    const calls: string[] = [];
    globalThis.safeModeCalls = calls;
    const relaunch = (options?: { readonly args?: readonly string[] }): void => {
      calls.push(`relaunch:${(options?.args ?? []).join(' ')}`);
    };
    const quit = (): void => {
      calls.push('quit');
    };
    const openPath = (path: string): Promise<string> => {
      calls.push(`openPath:${path}`);
      return Promise.resolve('');
    };
    const originals = {
      relaunch: electronApp.relaunch.bind(electronApp),
      quit: electronApp.quit.bind(electronApp),
      openPath: shell.openPath.bind(shell),
    };
    globalThis.safeModeOriginals = () => {
      Object.assign(electronApp, { relaunch: originals.relaunch, quit: originals.quit });
      Object.assign(shell, { openPath: originals.openPath });
    };
    Object.assign(electronApp, { relaunch, quit });
    Object.assign(shell, { openPath });
    return electronApp.relaunch === relaunch && shell.openPath === openPath;
  });
  if (!isReplaced) {
    throw new Error('换不掉主进程的重开应用、打开文件夹，不往下测');
  }
  return () => app.evaluate(() => [...(globalThis.safeModeCalls ?? [])]);
}

test('带 --safe-mode 启动：先出安全模式页（这次只起了系统插件），菜单写「正常重新启动」；点它以正常模式重开', async () => {
  const { app, window } = await desktop.launch({ isSafeMode: true });
  const safeMode = window.getByRole('dialog', { name: '安全模式' });
  await expect(safeMode.getByText('以安全模式启动：这次只起了系统插件')).toBeVisible();
  await expect.poll(() => menuLabelOf(app, 'restart')).toBe('正常重新启动');
  const calls = await recordSafeModeCalls(app);
  await safeMode.getByRole('button', { name: '正常重新启动' }).click(WITHOUT_SCROLLING);
  // 先确认一次（一审 S2）
  await window
    .getByRole('alertdialog', { name: '正常重新启动？' })
    .getByRole('button', { name: '重新启动' })
    .click(WITHOUT_SCROLLING);
  await expect.poll(calls).toEqual([expect.stringMatching(/^relaunch:(?!.*--safe-mode)/), 'quit']);
  await quitRestored(app);
});

test('菜单「插件恢复…」开安全模式页；页上「以安全模式重新启动」带 --safe-mode 重开，「打开日志文件夹」由主进程开', async () => {
  const { app, window } = await desktop.launch();
  await expect.poll(() => menuLabelOf(app, 'restart')).toBe('以安全模式重新启动');
  const calls = await recordSafeModeCalls(app);
  await clickMenu(app, 'recover-plugins');
  const safeMode = window.getByRole('dialog', { name: '安全模式' });
  await expect(safeMode.getByText('插件恢复：在这里停用插件、把插件回到上一个版本')).toBeVisible();
  await safeMode.getByRole('button', { name: '打开日志文件夹' }).click(WITHOUT_SCROLLING);
  await safeMode.getByRole('button', { name: '以安全模式重新启动' }).click(WITHOUT_SCROLLING);
  await window
    .getByRole('alertdialog', { name: '以安全模式重新启动？' })
    .getByRole('button', { name: '重新启动' })
    .click(WITHOUT_SCROLLING);
  await expect
    .poll(calls)
    .toEqual([
      expect.stringMatching(/^openPath:.+/),
      expect.stringMatching(/^relaunch:.*--safe-mode$/),
      'quit',
    ]);
  await quitRestored(app);
});

test('菜单「设置…」跟按 ⌘, 同一条路：设置入口在，打开设置', async () => {
  const { app, window } = await desktop.launch();
  await clickMenu(app, 'settings');
  await expect(window.getByRole('region', { name: '设置' })).toBeVisible();
  await desktop.quit(app);
});

// 一审 S7：主进程 → preload → 页面这条链。主进程照报可疑以后那样发给页面（不用等 15 秒），看页面接没接住
test('主进程判画布可疑、host 说不重载：经 preload 交给页面，窗口里只剩安全模式页', async () => {
  const { app, window } = await desktop.launch();
  await app.evaluate(({ BrowserWindow }) => {
    const [main] = BrowserWindow.getAllWindows();
    main?.webContents.send('openatelier:canvas-suspect', false);
  });
  const safeMode = window.getByRole('dialog', { name: '安全模式' });
  await expect(safeMode.getByText('「画布」插件起不来，也没有可以换回的版本')).toBeVisible();
  await expect(safeMode.getByRole('button', { name: '先回画布' })).toHaveCount(0);
  await desktop.quit(app);
});
