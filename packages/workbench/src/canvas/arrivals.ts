import type { CanvasHandle } from '@openatelier/client-core';
import { useEffect } from 'react';

// 刚到画布上的卡、刚并进来的页签（需求 0218）：记下 id 和时刻，界面挂上它的元素时问一次「是不是刚到的」，是就播出现动画。
// 镜头飞过去才挂上的卡（新卡不在眼前、镜头跟过去）也赶得上；过了时限还没挂上的不算，以后滚进眼前、切回这张画布再挂上，
// 都是原来就在的卡，不播。
const ARRIVAL_WINDOW_MS = 1000;

/** 一张画布上刚到的卡、页签。 */
export interface Arrivals {
  /** 记下这几个 id 刚到。 */
  readonly mark: (ids: readonly string[]) => void;
  /** 这个 id 是不是刚到、还没播过；问过一次就不算了（同一张卡挂两次只播一次）。 */
  readonly take: (id: string) => boolean;
}

export function createArrivals(now: () => number = () => performance.now()): Arrivals {
  const markedAt = new Map<string, number>();
  return {
    mark: (ids) => {
      const at = now();
      for (const id of ids) {
        markedAt.set(id, at);
      }
    },
    take: (id) => {
      const at = markedAt.get(id);
      markedAt.delete(id);
      return at !== undefined && now() - at <= ARRIVAL_WINDOW_MS;
    },
  };
}

/**
 * 画布上新出现的卡记进 `arrivals`：顶部栏 +、⌘D、宫格、agent 在后台开的、页签拖出来成的、⇧⌘T 开回来的，都是画布模型里
 * 多了一张卡，在这一处认，不用每条路各记一次。订阅的那一刻已经在的卡不算（打开画布、切过来时的卡都是原来就在的）。
 * 模型一变就同步记下，赶在界面挂上新卡之前。
 */
export function useCardArrivals(canvas: CanvasHandle, arrivals: Arrivals): void {
  useEffect(() => {
    let knownIds = new Set(canvas.getState().cards.map((card) => card.id));
    return canvas.subscribe(() => {
      const ids = canvas.getState().cards.map((card) => card.id);
      const newIds = ids.filter((id) => !knownIds.has(id));
      knownIds = new Set(ids);
      if (newIds.length > 0) {
        arrivals.mark(newIds);
      }
    });
  }, [canvas, arrivals]);
}
