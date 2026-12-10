import { zoomTierOf, type ZoomTier } from '@openatelier/client-core';
import { useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { closestCardElement } from '../drag/card-element.ts';
import type { CameraStore } from './camera-store.ts';
import { RASTER_SETTLE_MS } from './canvas-hooks.ts';

/**
 * 一张画布此刻在哪一档（需求 0189）。镜头每帧都在变，档却很少换：卡片框不跟着档重画，照常、缩略两档的差别全在
 * 样式里（画布区上的 `data-zoom-tier`），要按档做事的（按下拖整张卡、双击飞回 100%）在事件里现读；只有摘要面订阅它。
 */
export interface ZoomTierStore {
  readonly get: () => ZoomTier;
  /** 换档了就调 `listener`；返回取消订阅的函数。 */
  readonly subscribe: (listener: () => void) => () => void;
}

/** 画布区上「1 / 缩放」的变量：摘要面、缩放把手按屏幕大小画。 */
const INVERSE_ZOOM_VARIABLE = '--canvas-inverse-zoom';
const TIER_ATTRIBUTE = 'zoomTier';

const FULL_TIER: ZoomTier = 'full';

/**
 * 缩到缩略、摘要档时把卡里的焦点挪到卡框上（需求 0189 用户场景第 2 条：缩小了的卡不接鼠标键盘）：不然缩小前光标在便签里，
 * 缩到 50% 以后照样能打字，改到看不清（摘要档里根本没画）的内容里。焦点本来就在卡框上、不在卡里的不动。
 */
function moveFocusOutOfCardContent(area: HTMLElement): void {
  const active = area.ownerDocument.activeElement;
  if (!(active instanceof HTMLElement) || !area.contains(active)) {
    return;
  }
  const card = closestCardElement(active);
  if (card !== null && card !== active) {
    card.focus({ preventScroll: true });
  }
}

function createZoomTierStore(
  initial: ZoomTier,
): ZoomTierStore & { readonly set: (tier: ZoomTier) => void } {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (tier) => {
      if (tier === current) {
        return;
      }
      current = tier;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * 跟着镜头算档（带迟滞），写到画布区的 `data-zoom-tier` 上；「1 / 缩放」只在换档和镜头停下时写（每帧写会让所有卡重算样式，
 * 设计第 3.10 节第 1 条，照 tldraw 镜头动着时用防抖后的缩放值）。
 */
export function useZoomTierStore(
  camera: CameraStore,
  areaRef: RefObject<HTMLElement | null>,
): ZoomTierStore {
  const [store] = useState(() => createZoomTierStore(zoomTierOf(camera.get().zoom, 'full')));
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (area === null) {
      return undefined;
    }
    const writeInverseZoom = (): void => {
      area.style.setProperty(INVERSE_ZOOM_VARIABLE, String(1 / camera.get().zoom));
    };
    const writeTier = (): void => {
      area.dataset[TIER_ATTRIBUTE] = store.get();
      writeInverseZoom();
    };
    writeTier();
    let settleTimer = 0;
    const unsubscribe = camera.subscribe((next) => {
      const tier = zoomTierOf(next.zoom, store.get());
      if (tier !== store.get()) {
        store.set(tier);
        writeTier();
        if (tier !== FULL_TIER) {
          moveFocusOutOfCardContent(area);
        }
      }
      clearTimeout(settleTimer);
      // 跟世界层去掉 will-change 同一个时刻：停稳了再按新的缩放重算样式
      settleTimer = window.setTimeout(writeInverseZoom, RASTER_SETTLE_MS);
    });
    return () => {
      clearTimeout(settleTimer);
      unsubscribe();
    };
  }, [camera, areaRef, store]);
  return store;
}

/** 此刻在哪一档，换档时重画：只给真要按档换画法的地方用（摘要面），别的在事件里读 `store.get()`。 */
export function useZoomTier(store: ZoomTierStore): ZoomTier {
  return useSyncExternalStore(store.subscribe, store.get);
}
