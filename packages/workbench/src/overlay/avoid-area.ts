import { NO_AVOID_AREA, type AvoidApi } from '@openatelier/sdk';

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
