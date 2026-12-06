import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0025：全屏键由主进程在页面之前截下（before-input-event），切原生全屏；⌘W 由页面截下，不再关窗口。
// 真进全屏要 macOS 把应用切到最前面，主人正用着这台 Mac 时系统不一定让后台程序抢到前面，所以这里不真进全屏：
// 把按键直接交给主进程截键的那段，setFullScreen 换成记录。系统那边（进的是原生全屏、全屏时 Esc 不退出）
// 用系统事件按真键验过，记在需求 0025 的验收记录里
const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

/** 交给主进程截键那段的一次按下，字段跟 Electron 的 Input 一样。 */
interface KeyDown {
  readonly key: string;
  readonly code: string;
  /** 按着的修饰键。 */
  readonly held?: readonly ('meta' | 'control')[];
  readonly isComposing?: boolean;
}

/** 把几次按下依次交给主进程的 before-input-event：每一次有没有被截下，以及 setFullScreen 被怎么调了。 */
function interceptionsOf(
  app: ElectronApplication,
  keys: readonly KeyDown[],
): Promise<{ readonly prevented: boolean[]; readonly fullScreenCalls: boolean[] }> {
  return app.evaluate(({ BrowserWindow }, downs) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    const fullScreenCalls: boolean[] = [];
    mainWindow.setFullScreen = (isFullScreen: boolean) => {
      fullScreenCalls.push(isFullScreen);
    };
    const prevented = downs.map((down) => {
      const decision = { isPrevented: false };
      const input = {
        type: 'keyDown',
        key: down.key,
        code: down.code,
        meta: down.held?.includes('meta') ?? false,
        control: down.held?.includes('control') ?? false,
        alt: false,
        shift: false,
        isComposing: down.isComposing ?? false,
        isAutoRepeat: false,
      };
      const event = {
        preventDefault: () => {
          decision.isPrevented = true;
        },
      };
      mainWindow.webContents.emit('before-input-event', event, input);
      return decision.isPrevented;
    });
    return { prevented, fullScreenCalls };
  }, keys);
}

/** 用 Electron 的 sendInputEvent 按一个键：跟真按键一样先经过主进程，再到页面。 */
async function press(
  app: ElectronApplication,
  key: { readonly keyCode: string; readonly modifiers: readonly 'meta'[] },
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, { keyCode, modifiers }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    // sendInputEvent 要窗口有焦点
    mainWindow.show();
    for (const type of ['keyDown', 'keyUp'] as const) {
      mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers: [...modifiers] });
    }
  }, key);
}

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
  // 设置开着时页面上还有一个列页签的导航；窄条排在前面，设置是它最下面那个按钮
  const settings = window.getByRole('navigation').first().getByRole('button').last();
  const receivedKeys = await recordKeys(window);
  await press(app, { keyCode: ',', modifiers: ['meta'] });
  await expect(settings).toHaveAttribute('aria-current', 'true');
  await press(app, { keyCode: 'W', modifiers: ['meta'] });
  await expect.poll(receivedKeys).toEqual([',:true', 'w:true']);
  await expect(settings).toHaveAttribute('aria-current', 'true');
  expect(await windowCountOf(app)).toBe(1);
  await desktop.quit(app);
});
