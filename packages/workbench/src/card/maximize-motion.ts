import type { AreaSize, Camera, WorldRect } from '@openatelier/client-core';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { IslandInsets } from '../island/island-geometry.ts';
import { MOTION_EASING, prefersReducedMotion } from '../motion.ts';

// 照外壳别处过渡的时长
const MOTION_MS = 200;

/** 放大的卡铺满的那一块：画布区里的屏幕像素，左上角相对画布区。 */
export interface MaximizedBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 放大的卡铺在画布区里的哪一块：整个画布区让开浮岛那一条（需求 0195，设计第 10.2 节），浮岛不盖住卡里的东西。 */
export function maximizedBoxOf(area: AreaSize, insets: IslandInsets): MaximizedBox {
  return {
    left: insets.left,
    top: insets.top,
    width: Math.max(area.width - insets.left - insets.right, 0),
    height: Math.max(area.height - insets.top - insets.bottom, 0),
  };
}

/** 放大前后这张卡在世界层里的两种摆法：自己的那一块，和铺满画布区（让开浮岛以后）的那一块。 */
export interface MaximizeFrames {
  readonly rect: WorldRect;
  readonly camera: Camera;
  readonly box: MaximizedBox;
}

/** 放大着的卡在世界层里的 transform：摆在那一块的左上角对着的世界坐标，再按 1 / 缩放缩回来，内容不跟着画布缩放。 */
export function maximizedTransformOf(camera: Camera, box: MaximizedBox): string {
  const x = camera.x + box.left / camera.zoom;
  const y = camera.y + box.top / camera.zoom;
  return `${translate(x, y)} scale(${String(1 / camera.zoom)})`;
}

function translate(x: number, y: number): string {
  return `translate(${String(x)}px, ${String(y)}px)`;
}

/**
 * 放大、还原的两帧 transform（FLIP）：元素先换成终点的大小，再从「看起来还在起点」缩放过去。
 * 只动 transform，不动宽高（动画只动 transform 和 opacity，设计第 3.10 节）。
 */
export function maximizeKeyframes(isMaximizing: boolean, frames: MaximizeFrames): Keyframe[] {
  const { rect, camera, box } = frames;
  const maximized = maximizedTransformOf(camera, box);
  const own = translate(rect.x, rect.y);
  if (isMaximizing) {
    // 元素已经是铺满的那一块那么大：缩回卡自己那么大，摆在自己的位置上
    const shrink = `scale(${String(rect.w / box.width)}, ${String(rect.h / box.height)})`;
    return [{ transform: `${own} ${shrink}` }, { transform: maximized }];
  }
  // 元素已经是卡自己那么大：撑到铺满的那一块那么大，摆在那一块的左上角
  const corner = translate(camera.x + box.left / camera.zoom, camera.y + box.top / camera.zoom);
  const grow = `scale(${String(box.width / (camera.zoom * rect.w))}, ${String(box.height / (camera.zoom * rect.h))})`;
  return [{ transform: `${corner} ${grow}` }, { transform: own }];
}

/**
 * 放大和还原都是动过去的，不是瞬移（需求 0013）：放大状态一变，就在卡的元素上播一段 transform 动画。
 * 刚画出来时不播。`frames` 用函数读，播的那一刻才取镜头和画布区大小。
 */
export function useMaximizeMotion(
  elementRef: RefObject<HTMLElement | null>,
  isMaximized: boolean,
  frames: () => MaximizeFrames,
): void {
  const wasMaximizedRef = useRef(isMaximized);
  useLayoutEffect(() => {
    const element = elementRef.current;
    const hasChanged = wasMaximizedRef.current !== isMaximized;
    wasMaximizedRef.current = isMaximized;
    if (element === null || !hasChanged || prefersReducedMotion()) {
      return;
    }
    element.animate(maximizeKeyframes(isMaximized, frames()), {
      duration: MOTION_MS,
      easing: MOTION_EASING,
    });
  }, [elementRef, isMaximized, frames]);
}
