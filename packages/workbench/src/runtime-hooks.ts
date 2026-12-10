import type {
  PersistenceStatus,
  SettingsPageState,
  SettingsTabBadge,
  SettingsTabGroup,
  TabContent,
  TabNotice,
} from '@openatelier/client-core';
import type {
  CardTypeDefinition,
  InstalledPlugin,
  SettingsTabDefinition,
  TabId,
} from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import { useWorkbench } from './workbench-context.ts';

/** 页签的内容（建模型中、能显示了、建失败了、组件没登记）；变了就重画。 */
export function useTabContent(tabId: TabId): TabContent | undefined {
  const { runtime } = useWorkbench();
  const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
  return useSyncExternalStore(subscribe, () => runtime.tabContent(tabId));
}

/** 页签的模型现在是不是活动的；变了就重画。 */
export function useIsTabActive(tabId: TabId): boolean {
  const { runtime } = useWorkbench();
  const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
  return useSyncExternalStore(subscribe, () => runtime.isTabActive(tabId));
}

/** 在清单里声明了这个组件（模型类型 id）的插件；没有插件声明它时是 `undefined`。插件状态变了就重画（需求 0106）。 */
export function useDeclaringPlugin(componentId: string): InstalledPlugin | undefined {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.installedPlugins.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.installedPlugins.declaring(componentId));
}

/** 已登记的卡片类型（按 id 排序）；变了就重画。 */
export function useCardTypes(): readonly CardTypeDefinition[] {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.cardTypes.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.cardTypes.list());
}

/** 设置页现在的样子（开着没有、正看哪个页签、开着哪些卡）；变了就重画。 */
export function useSettingsState(): SettingsPageState {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.settings.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.settings.getState());
}

/** 一组里登记了的设置页签；变了就重画。 */
export function useSettingsTabs(group: SettingsTabGroup): readonly SettingsTabDefinition[] {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.settingsTabs.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.settingsTabs.list(group));
}

// 两个角标钩子共用：订阅系统页签角标的变化
function useBadgeSubscription() {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.settingsTabs.subscribeBadges(listener),
    [runtime],
  );
  return { runtime, subscribe };
}

/**
 * 一个系统页签现在的角标：数字是几，红点是 `'alert'`，没有是 `null`。变了就重画（需求 0235）。拆成值再比，信号源每次
 * 现做一个新对象也不会一直重画。
 */
export function useSettingsTabBadge(tabId: string): number | 'alert' | null {
  const { runtime, subscribe } = useBadgeSubscription();
  return useSyncExternalStore(subscribe, () => {
    const badge = runtime.settingsTabs.badgeOf(tabId);
    if (badge === null) {
      return null;
    }
    return badge.kind === 'alert' ? badge.kind : badge.count;
  });
}

/** 所有系统页签的角标合起来，浮岛齿轮上的小点按它画；变了就重画（需求 0235）。 */
export function useSystemSettingsBadge(): SettingsTabBadge['kind'] | null {
  const { runtime, subscribe } = useBadgeSubscription();
  return useSyncExternalStore(subscribe, () => runtime.settingsTabs.systemBadge());
}

/** 存储会话现在的状况（能编辑还是只读、写入有没有问题）；变了就重画。 */
export function usePersistenceStatus(): PersistenceStatus {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.persistence.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.persistence.getStatus());
}

/** 页签上的小提示（内容读不出来回到了初始状态、这次没能存下来）；变了就重画。 */
export function useTabNotice(tabId: TabId): TabNotice | undefined {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.persistence.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.persistence.tabNotice(tabId));
}
