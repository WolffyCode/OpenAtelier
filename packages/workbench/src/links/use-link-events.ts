import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { useEffect, useMemo } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { createLinkStore, type LinkUiState } from './link-store.ts';
import { revealCard } from '../canvas/reveal-card.ts';

const OPTION_KEY = 'Alt';

/**
 * 一张画布的联动界面状态，以及跟它有关的事件：按规则打开到这张画布时做到达提示，用户亲手开的把镜头飞到目标卡；
 * `ctx.open.focus` 切到这张画布上的卡时滚过去、闪一下；按住 ⌥ 画所有联动，松开（或者窗口失去焦点）就不画。
 */
export function useCanvasLinks(options: {
  readonly runtime: WorkbenchRuntime;
  readonly canvasId: CanvasId;
  readonly environment: CanvasEnvironment;
}): StoreApi<LinkUiState> {
  const { runtime, canvasId, environment } = options;
  const store = useMemo(() => createLinkStore(), []);
  useEffect(
    () =>
      runtime.subscribeOpens((event) => {
        if (event.canvasId !== canvasId || event.status === 'rejected') {
          return;
        }
        const card = environment.canvas.getState().cards.find((each) => each.id === event.cardId);
        // 不是用户亲手开的（agent 在后台开的）镜头不动，卡不在眼前由 OpenFeedback 在画布边上出胶囊（需求 0190）
        if (card !== undefined && event.isUserInitiated) {
          revealCard(environment, card);
        }
        store.getState().arrive({ ...event, at: performance.now() });
      }),
    [runtime, canvasId, environment, store],
  );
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
