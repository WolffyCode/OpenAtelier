import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';
import { interceptionsOf, menuIgnoredOf, press } from './key-presses.ts';

// 需求 0025：全屏键由主进程在页面之前截下（before-input-event），切原生全屏；⌘W 由页面截下，不再关窗口。
// 真进全屏要 macOS 把应用切到最前面，主人正用着这台 Mac 时系统不一定让后台程序抢到前面，所以这里不真进全屏：
// 把按键直接交给主进程截键的那段，setFullScreen 换成记录。系统那边（进的是原生全屏、全屏时 Esc 不退出）
// 用系统事件按真键验过，记在需求 0025 的验收记录里
const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

function windowCountOf(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
}

/** 页面收到的 keydown：键名和有没有被截下。 */
async function recordKeys(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    globalThis.receivedKeys = [];
    // 捕获阶段、比外壳晚登记：外壳截下的键也看得到，只是已经被它 preventDefault 了
    window.addEventListener(
      'keydown',
      (event) => {
        globalThis.receivedKeys?.push(`${event.key}:${String(event.defaultPrevented)}`);
      },
      true,
    );
  });
  return () => page.evaluate(() => globalThis.receivedKeys ?? []);
}

declare global {
  // 用例往页面里记它收到的按键
  var receivedKeys: string[] | undefined;
}

test('⌘↩、⌃⌘F 由主进程截下、页面收不到，切窗口全屏；Esc、单按 ↩、输入法组字时的 ⌘↩ 不截', async () => {
  const { app } = await desktop.launch();
  const { prevented, fullScreenCalls } = await interceptionsOf(app, [
    { key: 'Enter', code: 'Enter', held: ['meta'] },
    { key: 'f', code: 'KeyF', held: ['meta', 'control'] },
    { key: 'Escape', code: 'Escape' },
    { key: 'Enter', code: 'Enter' },
    { key: 'Enter', code: 'Enter', held: ['meta'], isComposing: true },
  ]);
  expect(prevented).toEqual([true, true, false, false, false]);
  // 窗口没真进全屏，两次都是「进」
  expect(fullScreenCalls).toEqual([true, true]);
  await desktop.quit(app);
});

test('⌘W 由页面截下，窗口还在', async () => {
  const { app, window } = await desktop.launch();
  const receivedKeys = await recordKeys(window);
  await press(app, { keyCode: 'W', modifiers: ['meta'] });
  await expect.poll(receivedKeys).toEqual(['w:true']);
  expect(await windowCountOf(app)).toBe(1);
  await desktop.quit(app);
});

test('⌘, 打开设置；设置开着时 ⌘W 由页面截下，窗口还在、设置还在（需求 0048）', async () => {
  const { app, window } = await desktop.launch();
  // 设置的入口是浮岛最右边的齿轮（需求 0196）
  const settings = window
    .getByRole('toolbar', { name: '浮岛' })
    .getByRole('button', { name: '设置', exact: true });
  const receivedKeys = await recordKeys(window);
  await press(app, { keyCode: ',', modifiers: ['meta'] });
  await expect(settings).toHaveAttribute('aria-current', 'true');
  await press(app, { keyCode: 'W', modifiers: ['meta'] });
  await expect.poll(receivedKeys).toEqual([',:true', 'w:true']);
  await expect(settings).toHaveAttribute('aria-current', 'true');
  expect(await windowCountOf(app)).toBe(1);
  await desktop.quit(app);
});

const ZOOM_KEYS = [
  { key: '=', code: 'Equal', held: ['meta'] },
  { key: '-', code: 'Minus', held: ['meta'] },
  { key: '0', code: 'Digit0', held: ['meta'] },
  { key: 'q', code: 'KeyQ', held: ['meta'] },
] as const;

test('画布缩放的 ⌘= ⌘- ⌘0 不让应用菜单接，⌘Q 照旧给菜单：主进程只认页面交过来的那份（需求 0189、0281）', async () => {
  const { app } = await desktop.launch();
  await expect.poll(() => menuIgnoredOf(app, ZOOM_KEYS)).toEqual([true, true, true, false]);
  await desktop.quit(app);
});

test('插件清单里标了 appMenu 的命令，它的键主进程也截下（需求 0281）', async () => {
  const { app, window } = await desktop.launch();
  const nine = [{ key: '9', code: 'Digit9', held: ['meta'] }] as const;
  await expect.poll(() => menuIgnoredOf(app, ZOOM_KEYS)).toEqual([true, true, true, false]);
  expect(await menuIgnoredOf(app, nine)).toEqual([false]);
  // 页面交过去的就是快捷键登记表里标了 appMenu 的那些；这里直接交一份带插件命令的，看主进程只按交来的认
  await window.evaluate(() =>
    globalThis.openatelierKeyboard?.setAppMenuCommands([
      { id: 'acme.viewer:bigger', keys: ['Meta+9'], appMenu: 'zoomIn' },
    ]),
  );
  await expect.poll(() => menuIgnoredOf(app, nine)).toEqual([true]);
  await desktop.quit(app);
});
