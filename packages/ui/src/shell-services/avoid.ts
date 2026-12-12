import { pageContractOf } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import { shellAvoidRules } from '@openatelier/protocol';
import type { PixelRect, WindowEdge } from '../edge-popover.ts';

/** 一个框四边各往里让多少。 */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** 四边都不让。 */
export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * 贴着窗口边的那一条此刻占的那块（需求 0263、0264）：它自己登记，提示、顶上提示、放大的卡、从那一条弹出的东西按它让开、
 * 按它摆。内核只认「占了哪块、贴哪条边」，不认是谁占的。
 */
export interface AvoidArea {
  /** 此刻在屏幕上的框（视口坐标）：藏成圆点时是圆点的框；没有那一条时是 `null`。 */
  readonly box: PixelRect | null;
  /** 贴着哪条边：从它弹出的东西从这一侧长出来。 */
  readonly edge: WindowEdge;
  /** 藏成了一个圆点（⌘\，需求 0195）：小地图、边缘提示跟着藏起来。 */
  readonly isHidden: boolean;
  /** 放大的卡、开着的设置页要让开的那一条；藏成圆点时不让。 */
  readonly insets: Insets;
}

/** 没有谁登记时：什么都不让，提示照常摆。 */
export const NO_AVOID_AREA: AvoidArea = {
  box: null,
  edge: 'bottom',
  isHidden: false,
  insets: NO_INSETS,
};

/** 内核的避让区服务 `openatelier.shell/avoid`（需求 0264）。 */
export interface AvoidApi {
  /** 登记自己此刻占的那块；只给出变了的几项。 */
  report(update: Partial<AvoidArea>): void;
  /** 此刻占着的那块；没有谁登记过是 {@link NO_AVOID_AREA}。 */
  current(): AvoidArea;
  /** 变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 避让区服务的契约。 */
export const avoidContract = pageContractOf<AvoidApi>(shellAvoidRules);

/** 贴着窗口边的那一条（现在是浮岛）的根元素带的属性：从它上面的按钮弹出的东西按它找位置。 */
export const FLOATING_BAR_SELECTOR = '[data-island-edge]';

/** 读避让区里的一部分；它变了就重画。`select` 要回不变的值（某一项本身、算出来的数），别每次新建对象。 */
export function useAvoid<Selected>(
  avoid: AvoidApi,
  select: (area: AvoidArea) => Selected,
): Selected {
  const subscribe = useCallback((listener: () => void) => avoid.subscribe(listener), [avoid]);
  return useSyncExternalStore(subscribe, () => select(avoid.current()));
}
