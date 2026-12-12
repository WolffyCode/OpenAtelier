import type { PersistenceStatus, TabContent, TabNotice } from '@openatelier/client-core';
import type { CardTypeDefinition, TabId } from '@openatelier/sdk';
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

/** 已登记的卡片类型（按 id 排序）；变了就重画。 */
export function useCardTypes(): readonly CardTypeDefinition[] {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.cardTypes.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.cardTypes.list());
}

/** 这台主机上有没有插件（`PluginTable.hasAnyPlugin`，需求 0260）；插件表变了就重算。 */
export function useHasAnyPlugin(): boolean {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.pluginTable.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.pluginTable.hasAnyPlugin());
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
