import type { AppUpdateView } from '@openatelier/client-core';
import { useEffect, useState, type RefObject } from 'react';
import {
  useAppUpdateEntry,
  useAppUpdateView,
  type AppUpdateEntry,
} from '../app-update/app-update-context.ts';
import { useUiStore } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';

/** 浮岛上的软件更新：入口（没交进来是 undefined）和此刻的样子。 */
export interface IslandUpdate {
  readonly entry: AppUpdateEntry | undefined;
  readonly view: AppUpdateView;
}

/**
 * 浮岛上的软件更新（需求 0227）：取入口和状态；应用菜单点了「检查更新…」时关掉设置、把圆点展开、查一次，等浮岛停稳再
 * 弹出更新面板。`isHidden` 是浮岛此刻收着或开着设置；`openPanel` 打开更新面板。
 */
export function useIslandUpdate(input: {
  readonly barRef: RefObject<HTMLElement | null>;
  readonly isHidden: boolean;
  readonly openPanel: () => void;
}): IslandUpdate {
  const { barRef, isHidden, openPanel } = input;
  const { runtime } = useWorkbench();
  const ui = useUiStore();
  const entry = useAppUpdateEntry();
  const view = useAppUpdateView(entry);
  const [isOpenRequested, setIsOpenRequested] = useState(false);
  useEffect(() => {
    if (entry?.onOpenRequest === undefined) {
      return undefined;
    }
    return entry.onOpenRequest(() => {
      runtime.settings.close();
      if (ui.getState().isIslandCollapsed) {
        ui.getState().toggleIslandCollapsed();
      }
      setIsOpenRequested(true);
      entry.service
        .check(true)
        .catch((error: unknown) => runtime.reportError('没能检查更新', error));
    });
  }, [entry, runtime, ui]);
  useEffect(() => {
    const bar = barRef.current;
    if (!isOpenRequested || isHidden || bar === null) {
      return undefined;
    }
    let isCancelled = false;
    // 刚从圆点展开时浮岛还在放大，这时量到的框是缩着的，面板会弹歪；等它的动画都停了再弹。被打断的动画也算停了
    const settling = bar.getAnimations().map((animation) => animation.finished);
    Promise.allSettled(settling)
      .then(() => {
        if (isCancelled) {
          return;
        }
        setIsOpenRequested(false);
        openPanel();
      })
      .catch((error: unknown) => runtime.reportError('没能打开更新面板', error));
    return () => {
      isCancelled = true;
    };
  }, [barRef, isOpenRequested, isHidden, openPanel, runtime]);
  return { entry, view };
}
