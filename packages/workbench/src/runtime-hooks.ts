import type { TabContent } from '@openatelier/client-core';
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
