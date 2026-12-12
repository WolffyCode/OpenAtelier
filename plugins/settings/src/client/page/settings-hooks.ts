import type { SettingsTabDefinition } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import type { SettingsPageState } from '../registry/settings-page.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

/** 设置页现在的样子（开着没有、正看哪个页签、开着哪些卡）；变了就重画。 */
export function useSettingsState(): SettingsPageState {
  const { page } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => page.subscribe(listener), [page]);
  return useSyncExternalStore(subscribe, () => page.getState());
}

/** 登记了的设置页签；变了就重画。 */
export function useSettingsTabs(): readonly SettingsTabDefinition[] {
  const { tabs } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => tabs.subscribe(listener), [tabs]);
  return useSyncExternalStore(subscribe, () => tabs.list());
}

/**
 * 一个系统页签现在的角标：数字是几，红点是 `'alert'`，没有是 `null`。变了就重画（需求 0235）。拆成值再比，信号源每次
 * 现做一个新对象也不会一直重画。
 */
export function useSettingsTabBadge(tabId: string): number | 'alert' | null {
  const { tabs } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => tabs.subscribeBadges(listener), [tabs]);
  return useSyncExternalStore(subscribe, () => {
    const badge = tabs.badgeOf(tabId);
    if (badge === null) {
      return null;
    }
    return badge.kind === 'alert' ? badge.kind : badge.count;
  });
}
