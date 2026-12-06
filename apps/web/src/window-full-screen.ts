import type { KeyboardSettings } from '@openatelier/sdk';
import { isFullScreenShortcut } from './desktop-bridge.ts';

// 浏览器页面的窗口全屏（需求 0025）。Mac 客户端里主进程在页面之前截下全屏键、切原生全屏，页面收不到，
// 所以这里只在浏览器页面里起作用。网页全屏时浏览器拿 Esc 退出全屏，页面收不到 Esc（取消拖动、还原放大的卡
// 都靠它）：进全屏后用 Keyboard Lock 把 Esc 留给页面。Chromium 有它，长按 Esc 照样退出；Safari 没有，
// Esc 照浏览器的规矩退出全屏
const KEYS_KEPT_IN_FULL_SCREEN = ['Escape'];

/** Keyboard Lock API；TypeScript 自带的 DOM 类型里还没有，只有 Chromium 实现了。 */
interface KeyboardLock {
  lock(keyCodes: readonly string[]): Promise<void>;
}

declare global {
  interface Navigator {
    readonly keyboard?: KeyboardLock;
  }
}

async function toggleFullScreen(): Promise<void> {
  if (document.fullscreenElement !== null) {
    await document.exitFullscreen();
    return;
  }
  await document.documentElement.requestFullscreen();
  await navigator.keyboard?.lock(KEYS_KEPT_IN_FULL_SCREEN);
}

/** 浏览器页面里按外壳的全屏键（默认 ⌘↩、⌃⌘F，按键那一刻问 `keyboard`）进出网页全屏。返回卸掉它的函数。 */
export function installFullScreenShortcut(
  keyboard: () => KeyboardSettings,
  onError: (error: unknown) => void,
): () => void {
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || !isFullScreenShortcut(event, keyboard())) {
      return;
    }
    event.preventDefault();
    toggleFullScreen().catch(onError);
  };
  window.addEventListener('keydown', handleKeyDown, true);
  return () => window.removeEventListener('keydown', handleKeyDown, true);
}
