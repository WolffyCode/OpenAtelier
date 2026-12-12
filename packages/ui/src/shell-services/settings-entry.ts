import {
  isSettingsOpenNow,
  isWaitingForSettings,
  settingsBadgeNow,
  subscribeSettingsBadge,
  subscribeSettingsOpen,
  subscribeSettingsWaiting,
  type PageFacade,
  type SettingsEntryApi,
  type SettingsEntryBadge,
} from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/** 设置面板开着没有；提供方不在时当没开；变了就重画。 */
export function useIsSettingsOpen(entry: PageFacade<SettingsEntryApi>): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeSettingsOpen(entry, listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => isSettingsOpenNow(entry));
}

/** 齿轮上的小点；提供方不在时没有点；变了就重画。 */
export function useSettingsEntryBadge(entry: PageFacade<SettingsEntryApi>): SettingsEntryBadge {
  const subscribe = useCallback(
    (listener: () => void) => subscribeSettingsBadge(entry, listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => settingsBadgeNow(entry));
}

/** 是不是在等设置起来（需求 0269）：点齿轮、按 ⌘,、从菜单开的都算；变了就重画。 */
export function useIsWaitingForSettings(entry: PageFacade<SettingsEntryApi>): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeSettingsWaiting(entry, listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => isWaitingForSettings(entry));
}
