import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { useEffect, useMemo } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { createLinkStore, type LinkUiState } from './link-store.ts';
import { revealCard, visibleShareOf } from '../canvas/reveal-card.ts';

const OPTION_KEY = 'Alt';

// 后台开的卡露出来这么多就不用在边上提示了（设计第 3.9 节「露出来一大半」）
const MOSTLY_VISIBLE_SHARE = 0.5;

/**
 * 按规则打开到这张画布时：用户亲手点的，镜头飞过去；不是用户点的（agent 在后台开的），镜头不动、卡不在眼前就在
 * 画布边上出小胶囊（需求 0190）；两种都做到达提示。
 */
function useArrivals(options: {
  readonly runtime: WorkbenchRuntime;
  readonly canvasId: CanvasId;
  readonly environment: CanvasEnvironment;
  readonly store: StoreApi<LinkUiState>;
}): void {
  const { runtime, canvasId, environment, store } = options;
  useEffect(
    () =>
      runtime.subscribeOpens((event) => {
        if (event.canvasId !== canvasId || event.status === 'rejected') {
          return;
        }
        const card = environment.canvas.getState().cards.find((each) => each.id === event.cardId);
        const at = performance.now();
        if (card !== undefined && event.isUserInitiated) {
          revealCard(environment, card);
        } else if (card !== undefined) {
          const share = visibleShareOf(environment.camera.get(), card.rect, environment.areaSize);
          if (share < MOSTLY_VISIBLE_SHARE) {
            store.getState().addBeacon({ cardId: card.id, tabId: event.tabId, at });
          }
        }
        store.getState().arrive({ ...event, at });
      }),
    [runtime, canvasId, environment, store],
  );
}

/**
 * 一张画布的联动界面状态，以及跟它有关的事件：按规则打开到这张画布时做到达提示；用户亲手点的，镜头飞过去，
 * 不是用户点的（agent 在后台开的），镜头不动、卡不在眼前就在画布边上出小胶囊（需求 0190）；
 * `ctx.open.focus` 切到这张画布上的卡时飞过去、闪一下；按住 ⌥ 画所有联动，松开（或者窗口失去焦点）就不画。
 */
export function useCanvasLinks(options: {
  readonly runtime: WorkbenchRuntime;
  readonly canvasId: CanvasId;
  readonly environment: CanvasEnvironment;
}): StoreApi<LinkUiState> {
  const { runtime, canvasId, environment } = options;
  const store = useMemo(() => createLinkStore(), []);
  useArrivals({ runtime, canvasId, environment, store });
  // ctx.open.focus 跟联动设置里「在画布上找到这张卡」看起来一样：滚过去，闪一下
  useEffect(
    () =>
      runtime.subscribeFocus((event) => {
        if (event.canvasId !== canvasId) {
          return;
        }
        const card = environment.canvas.getState().cards.find((each) => each.id === event.cardId);
        if (card === undefined) {
          return;
        }
        revealCard(environment, card);
        store.getState().flashCard(event.cardId);
      }),
    [runtime, canvasId, environment, store],
  );
  useEffect(() => {
    const show = (isShowingAll: boolean) => (event: KeyboardEvent) => {
      if (event.key === OPTION_KEY) {
        store.getState().showAll(isShowingAll);
      }
    };
    const handleKeyDown = show(true);
    const handleKeyUp = show(false);
    const handleBlur = (): void => store.getState().showAll(false);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [store]);
  return store;
}
