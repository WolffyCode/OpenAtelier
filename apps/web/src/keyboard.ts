import type { KeyboardPlatform } from '@openatelier/sdk';

// navigator.platform 在苹果设备上是 MacIntel、iPhone、iPad
const APPLE_PLATFORM = /^(Mac|iPhone|iPad|iPod)/;

/** 浏览器页面按哪个系统认键（需求 0045）：苹果的设备上 `Mod` 是 ⌘，别的系统上是 Ctrl。 */
export function keyboardPlatformOf(navigatorPlatform: string): KeyboardPlatform {
  return APPLE_PLATFORM.test(navigatorPlatform) ? 'mac' : 'other';
}
