// Mac 客户端测试怎么按键：直接交给主进程截键那段，或者经 Electron 走一遍主进程和页面
import type { ElectronApplication } from '@playwright/test';

/** 交给主进程截键那段的一次按下，字段跟 Electron 的 Input 一样。 */
export interface KeyDown {
  readonly key: string;
  readonly code: string;
  /** 按着的修饰键。 */
  readonly held?: readonly ('meta' | 'control')[];
  readonly isComposing?: boolean;
}

/** 把几次按下依次交给主进程的 before-input-event：每一次有没有被截下，以及 setFullScreen 被怎么调了。 */
export function interceptionsOf(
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
export async function press(
  app: ElectronApplication,
  key: { readonly keyCode: string; readonly modifiers: readonly ('meta' | 'control')[] },
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, { keyCode, modifiers }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    // 键盘事件要送到拿着焦点的页面：只在应用里给页面焦点，不显示窗口、不激活应用，不抢用户的焦点
    mainWindow.focusOnWebView();
    for (const type of ['keyDown', 'keyUp'] as const) {
      mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers: [...modifiers] });
    }
  }, key);
}

/**
 * 把几次按下依次交给主进程的 before-input-event：每一次应用菜单接不接（`setIgnoreMenuShortcuts` 最后设成了什么，需求 0281）。
 * `true` 是让应用菜单不接、按键交给页面。
 */
export function menuIgnoredOf(
  app: ElectronApplication,
  keys: readonly KeyDown[],
): Promise<boolean[]> {
  return app.evaluate(({ BrowserWindow }, downs) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    const { webContents } = mainWindow;
    const original = webContents.setIgnoreMenuShortcuts.bind(webContents);
    const decision = { isIgnored: false };
    webContents.setIgnoreMenuShortcuts = (isIgnored: boolean) => {
      decision.isIgnored = isIgnored;
    };
    try {
      return downs.map((down) => {
        decision.isIgnored = false;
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
        webContents.emit('before-input-event', { preventDefault: () => undefined }, input);
        return decision.isIgnored;
      });
    } finally {
      webContents.setIgnoreMenuShortcuts = original;
    }
  }, keys);
}
