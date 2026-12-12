import { avoidContract, NO_AVOID_AREA, type AvoidApi, type AvoidArea } from '@openatelier/ui';
import { useCallback, useSyncExternalStore } from 'react';
import { useShellService } from '../shell-service.ts';

// 内核的避让区（需求 0264）：贴着窗口边的那一条（现在是浮岛）登记自己占的那块，提示、存储提示、放大的卡、小地图、找卡片、
// 缩放菜单、设置面板都只读这里。没有谁登记时什么都不让

/** 建一份避让区；每个工作台一份，测试之间互不影响。 */
export function createAvoidArea(): AvoidApi {
  let area = NO_AVOID_AREA;
  const listeners = new Set<() => void>();
  return {
    report: (update) => {
      area = { ...area, ...update };
      listeners.forEach((listener) => listener());
    },
    current: () => area,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** 读避让区里的一部分；它变了就重画。`select` 要回不变的值（某一项本身、算出来的数），别每次新建对象。 */
export function useAvoid<Selected>(select: (area: AvoidArea) => Selected): Selected {
  const avoid = useShellService(avoidContract);
  const subscribe = useCallback((listener: () => void) => avoid.subscribe(listener), [avoid]);
  return useSyncExternalStore(subscribe, () => select(avoid.current()));
}
