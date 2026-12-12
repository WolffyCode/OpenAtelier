import type { PageFacade } from '@openatelier/sdk';
import type { SettingsEntryApi } from '@openatelier/ui';
import type { StoreApi } from 'zustand/vanilla';
import type { LocalHostNote, SafeModeReason, SafeModeState } from './safe-mode-store.ts';

const ONLINE = 'online';
// ⌘, 和菜单「设置…」都算从键盘开（菜单项带着 ⌘, 这个键）
const FROM_KEYBOARD = { isFromKeyboard: true } as const;

/**
 * 要经设置入口（角色契约 `settings-entry`）做的事：入口在就照 `act` 做；没人提供时开安全模式页（需求 0267、0283 复审）。设置起不来时
 * 插件的事只能在安全模式页里处理，所以不出提示、也不调门面（门面这时一调就同步抛 `UNAVAILABLE`，会从点击处理里冒出去）。
 */
export function withSettingsOrSafeMode(
  settingsEntry: PageFacade<SettingsEntryApi>,
  safeMode: StoreApi<SafeModeState>,
  act: (settingsEntry: PageFacade<SettingsEntryApi>) => void,
): void {
  if (settingsEntry.status().state === ONLINE) {
    act(settingsEntry);
    return;
  }
  safeMode.getState().open('settings-missing');
}

/**
 * ⌘, 、菜单「设置…」和浮岛齿轮（需求 0267、0283 审核 M1）：开关设置，设置入口不在时开安全模式页，设置坏了也能救。按键分发、页面
 * 入口、齿轮都走这一个；`isFromKeyboard` 是用键盘开的，光标放进搜索框。
 */
export function toggleSettingsOrSafeMode(
  settingsEntry: PageFacade<SettingsEntryApi>,
  safeMode: StoreApi<SafeModeState>,
  options: { readonly isFromKeyboard: boolean },
): void {
  withSettingsOrSafeMode(settingsEntry, safeMode, (entry) => entry.toggle(options));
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
    openSettings: () => toggleSettingsOrSafeMode(settingsEntry(), safeMode, FROM_KEYBOARD),
  };
}
