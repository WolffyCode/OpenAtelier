import { zoomCameraAt, type Camera } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { useEffect, type RefObject } from 'react';
import { isPointerDragging } from '../drag/pointer-drag.ts';
import type { CameraStore } from './camera-store.ts';

// 画布上的滚轮看「选中」，不看指针（需求 0186，设计第 11.3 节）：没选中卡时在哪都是平移画布；选中了一张卡、指针在它的
// 内容上，才滚内容，滚到头就停、画布不动；⌃ + 滚轮、捏合在哪都是以指针为中心缩放。

/**
 * 这一下滚轮归谁：
 * - `content`：交给卡里的内容，浏览器照常滚它；画布区本身不能滚，滚到头也带不走画布。
 * - `pan`：平移画布。
 * - `zoom`：以指针为中心缩放画布。
 * - `block`：拦下，什么都不做（放大着一张卡时按着 ⌃，不让浏览器整页缩放）。
 */
export type CanvasWheelOwner = 'content' | 'pan' | 'zoom' | 'block';

/** 一下手势：事件间隔这么久以内算同一下，主人不换（照 OpenCove 的 TRACKPAD_GESTURE_LOCK_GAP_MS）。 */
const GESTURE_GAP_MS = 220;
const LINE_HEIGHT_PX = 16;
const LINE_MODE = 1;
const PAGE_MODE = 2;
// 一格增量大的（鼠标滚轮）和小的（触控板捏合）换算成缩放比例的系数不一样，两种才都顺（设计第 11.6 节第 6 条）
const COARSE_WHEEL_DELTA = 50;
const COARSE_ZOOM_RATE = 0.0025;
const FINE_ZOOM_RATE = 0.012;
const CARD_BODY_SELECTOR = '[data-card-body]';
const CARD_SELECTOR = '[data-card-id]';

/** 判断这一下滚轮归谁要的东西。 */
export interface WheelSituation {
  readonly isMaximized: boolean;
  readonly selectedCardId: CardId | null;
}

/** 指针在不在选中的那张卡的内容里（标题栏不算：没东西可滚）。 */
function isOnSelectedContent(target: EventTarget | null, selectedCardId: CardId | null): boolean {
  if (selectedCardId === null || !(target instanceof Element)) {
    return false;
  }
  const body = target.closest(CARD_BODY_SELECTOR);
  return body?.closest(CARD_SELECTOR)?.getAttribute('data-card-id') === selectedCardId;
}

/** 不看手势锁时，这一下滚轮归谁。 */
export function wheelOwnerOf(event: WheelEvent, situation: WheelSituation): CanvasWheelOwner {
  if (event.ctrlKey) {
    return situation.isMaximized ? 'block' : 'zoom';
  }
  if (situation.isMaximized) {
    return 'content';
  }
  if (isPointerDragging()) {
    return 'pan';
  }
  return isOnSelectedContent(event.target, situation.selectedCardId) ? 'content' : 'pan';
}

function pixelsPerDelta(deltaMode: number, pageHeight: number): number {
  if (deltaMode === LINE_MODE) {
    return LINE_HEIGHT_PX;
  }
  return deltaMode === PAGE_MODE ? pageHeight : 1;
}

/** 滚轮增量换成像素：按行、按页给的换算一下。 */
export function wheelPixels(event: WheelEvent, pageHeight: number): { x: number; y: number } {
  const unit = pixelsPerDelta(event.deltaMode, pageHeight);
  const x = event.deltaX * unit;
  const y = event.deltaY * unit;
  // 按着 Shift 的鼠标滚轮只给竖的增量：当横着走
  const isShiftedVertical = event.shiftKey && x === 0;
  return isShiftedVertical ? { x: y, y: 0 } : { x, y };
}

/** 一下平移：画布跟着手指走，增量是屏幕像素，换成世界坐标要除以缩放。 */
export function pannedCamera(camera: Camera, delta: { x: number; y: number }): Camera {
  return { ...camera, x: camera.x + delta.x / camera.zoom, y: camera.y + delta.y / camera.zoom };
}

/** 一下缩放：以 `anchor`（画布区里的屏幕像素）为中心，那一点下面的世界坐标不动。 */
export function zoomedCamera(
  camera: Camera,
  change: { readonly deltaY: number; readonly anchor: { x: number; y: number } },
): Camera {
  const rate = Math.abs(change.deltaY) >= COARSE_WHEEL_DELTA ? COARSE_ZOOM_RATE : FINE_ZOOM_RATE;
  return zoomCameraAt(camera, change.anchor, camera.zoom * Math.exp(-change.deltaY * rate));
}

/**
 * 画布区上的滚轮（需求 0186）：按 {@link wheelOwnerOf} 定这一下归谁；一下手势（{@link GESTURE_GAP_MS} 内）从头到尾归同一个，
 * 从画布开始的平移滑过选中的卡照样平移，从内容开始的滚动滑出卡也不带走画布。
 */
export function useCanvasWheel(
  areaRef: RefObject<HTMLDivElement | null>,
  options: { readonly camera: CameraStore; readonly situation: () => WheelSituation },
): void {
  const { camera, situation } = options;
  useEffect(() => {
    const area = areaRef.current;
    if (area === null) {
      return undefined;
    }
    let lastAt = Number.NEGATIVE_INFINITY;
    let isCtrlHeldBefore = false;
    let owner: CanvasWheelOwner = 'pan';
    let origin = { x: 0, y: 0 };
    const handleWheel = (event: WheelEvent): void => {
      // 卡里的东西（比如放不下的页签条）已经把这一下滚轮用掉了
      if (event.defaultPrevented) {
        return;
      }
      // 隔了一会儿、或者按下松开了 ⌃（平移和缩放换了），都算新的一下
      const isSameGesture =
        event.timeStamp - lastAt <= GESTURE_GAP_MS && event.ctrlKey === isCtrlHeldBefore;
      lastAt = event.timeStamp;
      isCtrlHeldBefore = event.ctrlKey;
      if (!isSameGesture) {
        owner = wheelOwnerOf(event, situation());
        // 一下手势开头量一次画布区在哪，手势中间不再读布局
        const box = area.getBoundingClientRect();
        origin = { x: box.left, y: box.top };
      }
      if (owner === 'content') {
        return;
      }
      // 要能 preventDefault：不然浏览器会拿 ⌃ + 滚轮去整页缩放、拿触控板横扫去翻页
      event.preventDefault();
      if (owner === 'pan') {
        camera.set(pannedCamera(camera.get(), wheelPixels(event, area.clientHeight)));
      } else if (owner === 'zoom') {
        const anchor = { x: event.clientX - origin.x, y: event.clientY - origin.y };
        camera.set(
          zoomedCamera(camera.get(), { deltaY: wheelPixels(event, area.clientHeight).y, anchor }),
        );
      }
    };
    area.addEventListener('wheel', handleWheel, { passive: false });
    return () => area.removeEventListener('wheel', handleWheel);
  }, [areaRef, camera, situation]);
}
