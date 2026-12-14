import type { HostConnectionState } from '@openatelier/sdk';
import { useDisplayText } from '@openatelier/ui';
import { useCallback, useSyncExternalStore } from 'react';
import type { SettingsHostChoice, SettingsPageState } from '../registry/settings-page.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

/** 设置页现在的样子（开着没有、正看哪、开着哪几层）；变了就重画。 */
export function useSettingsState(): SettingsPageState {
  const { page } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => page.subscribe(listener), [page]);
  return useSyncExternalStore(subscribe, () => page.getState());
}

/**
 * 主机组对着的那台在左栏、目录条上怎么写（需求 0300、0303）：握手报的机器名（没连上过是 `null`）、连接状态；下拉里列的几台变了
 * 也重画。
 */
export function useSelectedHost(): {
  readonly name: string | null;
  readonly state: HostConnectionState | undefined;
  readonly choices: readonly SettingsHostChoice[];
} {
  const { host } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => host.subscribe(listener), [host]);
  const name = useSyncExternalStore(subscribe, () => host.name());
  const state = useSyncExternalStore(subscribe, () => host.state());
  // 下拉里的几台：拼成一串字比，内容没变就不重画（门面每次给新数组）
  useSyncExternalStore(subscribe, () => JSON.stringify([host.selected(), host.choices()]));
  return { name, state, choices: host.choices() };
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
