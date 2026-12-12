import {
  settingsEntryContract,
  type SettingsEntryApi,
  type SettingsEntryBadge,
} from '@openatelier/ui';
import { useCallback, useSyncExternalStore } from 'react';
import { useShellService } from './shell-service.ts';

// 内核认的「设置入口」（需求 0263、0264）：角色契约 `settingsEntryContract`，谁当设置谁提供。画布、浮岛、按键分发只经它找设置，
// 不 import 设置的代码；设置还在壳子里时，它的实现由工作台装配时交给内核登记（`settings/settings-entry-of.ts`）。

/** 取设置入口。 */
export function useSettingsEntry(): SettingsEntryApi {
  return useShellService(settingsEntryContract);
}

/** 设置面板开着没有；变了就重画。 */
export function useIsSettingsOpen(): boolean {
  const entry = useSettingsEntry();
  const subscribe = useCallback((listener: () => void) => entry.subscribe(listener), [entry]);
  return useSyncExternalStore(subscribe, () => entry.isOpen());
}

/** 齿轮上的小点；变了就重画。 */
export function useSettingsEntryBadge(): SettingsEntryBadge {
  const entry = useSettingsEntry();
  const subscribe = useCallback((listener: () => void) => entry.subscribeBadge(listener), [entry]);
  return useSyncExternalStore(subscribe, () => entry.badge());
}
