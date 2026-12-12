import type { PageFacade, SafeModeApi } from '@openatelier/sdk';
import { toggleSettingsOrSafeMode, type SettingsEntryApi } from '@openatelier/ui';
import type { StoreApi } from 'zustand/vanilla';
import type { LocalHostNote, SafeModeReason, SafeModeState } from './safe-mode-store.ts';

// ⌘, 和菜单「设置…」都算从键盘开（菜单项带着 ⌘, 这个键）
const FROM_KEYBOARD = { isFromKeyboard: true } as const;

/** 内核页面侧服务 `openatelier.shell/safe-mode` 的实现（需求 0283）：开这一份状态的安全模式页。 */
export function safeModeServiceOf(safeMode: StoreApi<SafeModeState>): SafeModeApi {
  return { open: (reason) => safeMode.getState().open(reason) };
}

/** 页面入口（apps/web）管安全模式页用的：开它、记下本机 host 是不是安全模式、⌘, 那条路。 */
export interface SafeModeControl {
  open(reason: SafeModeReason): void;
  /**
   * 本机 host 的握手说的：是不是以安全模式起的（是的话页上的重新启动写「正常重新启动」）、版本组里担着角色的插件（插件表分段）。
   */
  noteLocalHost(localHost: LocalHostNote): void;
  /** 菜单「设置…」：跟按 ⌘, 同一条路。 */
  openSettings(): void;
}

/** 照这两样建页面入口用的控制。 */
export function safeModeControlOf(
  safeMode: StoreApi<SafeModeState>,
  settingsEntry: () => PageFacade<SettingsEntryApi>,
): SafeModeControl {
  return {
    open: (reason) => safeMode.getState().open(reason),
    noteLocalHost: (localHost) => safeMode.getState().noteLocalHost(localHost),
    openSettings: () =>
      toggleSettingsOrSafeMode(settingsEntry(), safeModeServiceOf(safeMode), FROM_KEYBOARD),
  };
}
