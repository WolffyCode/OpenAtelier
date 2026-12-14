import type { HostConnectionState } from '@openatelier/sdk';
import { useDisplayText } from '@openatelier/ui';
import { useCallback, useSyncExternalStore } from 'react';
import type { SettingsPageState } from '../registry/settings-page.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

/** 设置页现在的样子（开着没有、正看哪、开着哪几层）；变了就重画。 */
export function useSettingsState(): SettingsPageState {
  const { page } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => page.subscribe(listener), [page]);
  return useSyncExternalStore(subscribe, () => page.getState());
}

/** 本机那台主机在左栏、目录条上怎么写（需求 0300）：握手报的机器名（没连上过是 `null`）、连接状态。 */
export function useLocalHost(): {
  readonly name: string | null;
  readonly state: HostConnectionState | undefined;
} {
  const { host } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => host.subscribe(listener), [host]);
  const name = useSyncExternalStore(subscribe, () => host.name());
  const state = useSyncExternalStore(subscribe, () => host.state());
  return { name, state };
}

/** 登记表第几版；登记、撤掉了就重画（拿它当重算左栏、搜索的依据）。 */
export function useRegistryRevision(): number {
  const { registry } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => registry.subscribe(listener), [registry]);
  return useSyncExternalStore(subscribe, () => registry.revision());
}

/**
 * 左栏一项现在的角标：数字是几，红点是 `'alert'`，没有是 `null`。变了就重画（需求 0235）。拆成值再比，信号源每次现做一个新对象
 * 也不会一直重画。
 */
export function useSettingsBadge(id: string): number | 'alert' | 'info' | 'warning' | null {
  const { registry } = useSettingsRuntime();
  const subscribe = useCallback(
    (listener: () => void) => registry.subscribeBadges(listener),
    [registry],
  );
  return useSyncExternalStore(subscribe, () => {
    const badge = registry.badgeOf(id);
    if (badge === null) {
      return null;
    }
    if (badge.kind === 'dot') {
      return badge.tone;
    }
    return badge.kind === 'alert' ? badge.kind : badge.count;
  });
}

/** 组的总览页上这一页那一行写的一句（需求 0288）：角标带着的话，按现在的语言取；没有是 `null`。变了就重画。 */
export function useSettingsBadgeSummary(id: string): string | null {
  const { registry } = useSettingsRuntime();
  const display = useDisplayText();
  const subscribe = useCallback(
    (listener: () => void) => registry.subscribeBadges(listener),
    [registry],
  );
  return useSyncExternalStore(subscribe, () => {
    const badge = registry.badgeOf(id);
    return badge?.kind === 'dot' ? display(badge.summary) : null;
  });
}

/** 左栏这一页手动收起展开过没有；变了就重画。 */
export function useExpansion(pageId: string): boolean | undefined {
  const { ui } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => ui.subscribeExpansion(listener), [ui]);
  return useSyncExternalStore(subscribe, () => ui.expansionOf(pageId));
}

/** 正看着的是哪一项（左栏亮它）：子页的层在就是子页，不然是页；总览页时是 `null`。 */
export function currentEntryOf(state: SettingsPageState): string | null {
  if (state.where.kind === 'overview') {
    return null;
  }
  return state.layers[1]?.entryId ?? state.where.pageId;
}
