import type { WorkbenchRuntime } from '@openatelier/client-core';
import { createContext, useContext } from 'react';
import type { KernelRuntime } from '../workbench-context.ts';

/**
 * 画布用的那一半运行时（需求 0263）：画布列表、画布模型、建卡和页签、打开和焦点的通知，加上内核那一半。
 * 画布搬成插件之前，这些再改成走内核服务。
 */
export type CanvasRuntime = KernelRuntime &
  Pick<
    WorkbenchRuntime,
    | 'canvasList'
    | 'canvas'
    | 'createBlankCard'
    | 'addBlankTab'
    | 'fillBlankTab'
    | 'isCanvasUnreadable'
    | 'setViewport'
    | 'setVisibleCards'
    | 'subscribeFocus'
    | 'subscribeOpens'
    | 'whenTabReady'
  >;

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
