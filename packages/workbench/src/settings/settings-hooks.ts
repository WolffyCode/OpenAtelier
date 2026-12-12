import type { SettingsPageState, SettingsTabGroup } from '@openatelier/client-core';
import type { SettingsTabDefinition } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import { useSettingsRuntime } from './settings-runtime.ts';

/** 设置页现在的样子（开着没有、正看哪个页签、开着哪些卡）；变了就重画。 */
export function useSettingsState(): SettingsPageState {
  const runtime = useSettingsRuntime();
  const subscribe = useCallback(
    (listener: () => void) => runtime.settings.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.settings.getState());
}

/** 一组里登记了的设置页签；变了就重画。 */
export function useSettingsTabs(group: SettingsTabGroup): readonly SettingsTabDefinition[] {
  const runtime = useSettingsRuntime();
  const subscribe = useCallback(
    (listener: () => void) => runtime.settingsTabs.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.settingsTabs.list(group));
}

/**
 * 一个系统页签现在的角标：数字是几，红点是 `'alert'`，没有是 `null`。变了就重画（需求 0235）。拆成值再比，信号源每次
 * 现做一个新对象也不会一直重画。
 */
export function useSettingsTabBadge(tabId: string): number | 'alert' | null {
  const runtime = useSettingsRuntime();
  const subscribe = useCallback(
    (listener: () => void) => runtime.settingsTabs.subscribeBadges(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => {
    const badge = runtime.settingsTabs.badgeOf(tabId);
    if (badge === null) {
      return null;
    }
    return badge.kind === 'alert' ? badge.kind : badge.count;
  });
}
