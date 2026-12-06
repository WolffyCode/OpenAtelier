import type { KeyboardSettings } from '@openatelier/sdk';

// navigator.platform 在苹果设备上是 MacIntel、iPhone、iPad
const APPLE_PLATFORM = /^(Mac|iPhone|iPad|iPod)/;

/**
 * 浏览器页面按哪个系统认键、用户改过哪些快捷键（需求 0045）：苹果的设备上 `Mod` 是 ⌘，别的系统上是 Ctrl。
 * 用户改过的这次还没有：设置页和全局配置做好以后从配置读。
 */
export function browserKeyboard(navigatorPlatform: string): KeyboardSettings {
  return { platform: APPLE_PLATFORM.test(navigatorPlatform) ? 'mac' : 'other', overrides: {} };
}
