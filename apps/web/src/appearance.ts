import { appearanceStyleText, type ColorSchemeSource } from '@openatelier/client-core';
import type { AppearanceService, ThemeKind } from '@openatelier/sdk';
import {
  APPEARANCE_STYLE_ATTRIBUTE,
  APPEARANCE_STYLE_KEY,
  pasteAppearanceStyle,
} from './boot/appearance-boot.ts';
import type { WindowReceiver } from './desktop-bridge.ts';

const LIGHT_QUERY = '(prefers-color-scheme: light)';
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** `matchMedia` 给的那个对象里用得着的部分。 */
export type MediaQuery = Pick<
  MediaQueryList,
  'matches' | 'addEventListener' | 'removeEventListener'
>;

/** 系统现在是深是浅：浏览器的 `prefers-color-scheme`，Mac 客户端里跟着 macOS。 */
export function colorSchemeOf(matchMedia: (query: string) => MediaQuery): ColorSchemeSource {
  const query = matchMedia(LIGHT_QUERY);
  return {
    current: (): ThemeKind => (query.matches ? 'light' : 'dark'),
    subscribe: (listener) => {
      query.addEventListener('change', listener);
      return () => query.removeEventListener('change', listener);
    },
  };
}

/** 外观贴到哪：页面；Mac 客户端里还有窗口，要跟着换底色。 */
export interface AppearanceTargets {
  readonly document: Document;
  readonly window: WindowReceiver | undefined;
}

function applyAppearance(appearance: AppearanceService, targets: AppearanceTargets): void {
  const current = appearance.current();
  const text = appearanceStyleText(current);
  pasteAppearanceStyle(targets.document, text, APPEARANCE_STYLE_ATTRIBUTE);
  try {
    localStorage.setItem(APPEARANCE_STYLE_KEY, text);
  } catch {
    // 存不了（存储满了、浏览器不让用）只是下次首屏等主脚本上色，不影响这一次
  }
  const chrome = current.theme.colors.chrome;
  // 窗口底色只认 #rrggbb；插件主题写成别的写法时窗口保持原来的底色，页面照样是对的
  if (HEX_COLOR.test(chrome)) {
    targets.window?.setBackgroundColor(chrome);
  }
}

/**
 * 现在贴一次外观（需求 0103），以后每次变了整块再换，同时留一份给下次的首屏脚本；页面开着就一直跟着，不用停。
 */
export function followAppearance(appearance: AppearanceService, targets: AppearanceTargets): void {
  applyAppearance(appearance, targets);
  appearance.watch(() => applyAppearance(appearance, targets));
}
