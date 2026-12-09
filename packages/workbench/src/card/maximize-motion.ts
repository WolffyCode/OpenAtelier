import type { AreaSize, Camera, WorldRect } from '@openatelier/client-core';
import { useLayoutEffect, useRef, type RefObject } from 'react';

// 照外壳别处过渡的时长和缓动（--oa-ease）
const MOTION_MS = 200;
const MOTION_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
// 系统设置了减少动态效果就不播（外壳的 CSS 过渡也照这个关掉，见 ui 的 theme.css）
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** 放大前后这张卡在世界层里的两种摆法：自己的那一块，和铺满画布区的那一块。 */
export interface MaximizeFrames {
  readonly rect: WorldRect;
  readonly camera: Camera;
  readonly area: AreaSize;
}

function translate(x: number, y: number): string {
  return `translate(${String(x)}px, ${String(y)}px)`;
}

/**
 * 放大、还原的两帧 transform（FLIP）：元素先换成终点的大小，再从「看起来还在起点」缩放过去。
 * 只动 transform，不动宽高（动画只动 transform 和 opacity，设计第 3.10 节）。
 */
export function maximizeKeyframes(isMaximizing: boolean, frames: MaximizeFrames): Keyframe[] {
  const { rect, camera, area } = frames;
  const maximized = `${translate(camera.x, camera.y)} scale(${String(1 / camera.zoom)})`;
  const own = translate(rect.x, rect.y);
  if (isMaximizing) {
    // 元素已经是画布区那么大：缩回卡自己那么大，摆在自己的位置上
    const shrink = `scale(${String(rect.w / area.width)}, ${String(rect.h / area.height)})`;
    return [{ transform: `${own} ${shrink}` }, { transform: maximized }];
  }
  // 元素已经是卡自己那么大：撑到画布区那么大，摆在镜头左上角
  const grow = `scale(${String(area.width / (camera.zoom * rect.w))}, ${String(area.height / (camera.zoom * rect.h))})`;
  return [{ transform: `${translate(camera.x, camera.y)} ${grow}` }, { transform: own }];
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
    if (element === null || !hasChanged || matchMedia(REDUCED_MOTION_QUERY).matches) {
      return;
    }
    element.animate(maximizeKeyframes(isMaximized, frames()), {
      duration: MOTION_MS,
      easing: MOTION_EASING,
    });
  }, [elementRef, isMaximized, frames]);
}
