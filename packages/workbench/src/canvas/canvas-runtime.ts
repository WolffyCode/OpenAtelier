import type { CanvasPersistence, TabNotice, WorkbenchRuntime } from '@openatelier/client-core';
import type { CardTypeDefinition, TabId } from '@openatelier/sdk';
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

/**
 * 画布自己的运行时（需求 0263、0273）：画布列表、画布模型、建卡和页签、打开和焦点的通知、卡片类型的登记表，加上存储里画布格式
 * 那几件（布局、删掉的画布还能不能撤回）。对内核的别的一概经内核服务（`useShellService`），画布搬成插件时这几样跟着画布走。
 */
export type CanvasRuntime = Pick<
  WorkbenchRuntime,
  | 'canvasList'
  | 'canvas'
  | 'cardTypes'
  | 'createBlankCard'
  | 'addBlankTab'
  | 'fillBlankTab'
  | 'isCanvasUnreadable'
  | 'setViewport'
  | 'setVisibleCards'
  | 'subscribe'
  | 'subscribeFocus'
  | 'subscribeOpens'
> & {
  readonly persistence: Pick<
    CanvasPersistence,
    'layoutOf' | 'canRestoreDeletedCanvas' | 'releaseDeletedCanvas' | 'tabNotice' | 'subscribe'
  >;
};

/** 工作台里画布用的运行时。 */
export const CanvasRuntimeContext = createContext<CanvasRuntime | null>(null);

/** 取画布用的运行时。 */
export function useCanvasRuntime(): CanvasRuntime {
  const runtime = useContext(CanvasRuntimeContext);
  if (runtime === null) {
    throw new Error('useCanvasRuntime 只能在 Workbench 里面用');
  }
  return runtime;
}

/** 已登记的卡片类型（按 id 排序）；变了就重画。 */
export function useCardTypes(): readonly CardTypeDefinition[] {
  const { cardTypes } = useCanvasRuntime();
  const subscribe = useCallback(
    (listener: () => void) => cardTypes.subscribe(listener),
    [cardTypes],
  );
  return useSyncExternalStore(subscribe, () => cardTypes.list());
}

/** 这个页签上的小提示（内容读不出来回到了初始、这次没存下来，需求 0281 从内核存储服务挪到画布）；变了就重画。 */
export function useTabNotice(tabId: TabId): TabNotice | undefined {
  const { persistence } = useCanvasRuntime();
  const subscribe = useCallback(
    (listener: () => void) => persistence.subscribe(listener),
    [persistence],
  );
  return useSyncExternalStore(subscribe, () => persistence.tabNotice(tabId));
}
