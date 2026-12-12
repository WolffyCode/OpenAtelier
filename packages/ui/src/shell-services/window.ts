import { shellWindowRules } from '@openatelier/protocol';
import { pageContractOf } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import type { Insets } from './avoid.ts';

/** 内核的窗口 `openatelier.shell/window`（需求 0273）：这一份只开系统的红绿灯那一条。 */
export interface WindowApi {
  /** 顶上红绿灯那一条此刻多高：Mac 客户端不全屏时有，全屏、浏览器页面里是 0。 */
  controlsBand(): number;
  /** 红绿灯露没露着变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 窗口的契约。 */
export const windowContract = pageContractOf<WindowApi>(shellWindowRules);

/** 让开贴边那一条，顶上再至少让开红绿灯那一条（`bandTop`）：放大的卡、开着的设置页都照这个让。 */
export function clearOfControlsBand(insets: Insets, bandTop: number): Insets {
  return { ...insets, top: Math.max(insets.top, bandTop) };
}

/** 顶上红绿灯那一条此刻多高；变了就重画。 */
export function useControlsBand(windowService: WindowApi): number {
  const subscribe = useCallback(
    (listener: () => void) => windowService.subscribe(listener),
    [windowService],
  );
  return useSyncExternalStore(subscribe, () => windowService.controlsBand());
}
