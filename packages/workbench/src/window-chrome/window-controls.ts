import type { WindowApi } from '@openatelier/sdk';
import { useSyncExternalStore } from 'react';
import { TRAFFIC_BAND } from './traffic-chip.ts';

// Mac 客户端开了 titleBarOverlay（apps/desktop/src/main.ts），页面能从 Chromium 的 Window Controls Overlay 知道红绿灯
// 露没露着：露着时 visible 为真，全屏时系统把红绿灯收进菜单栏、它变成假，变的时候发 geometrychange。浏览器页面里
// 没有这个接口或者一直是假
const GEOMETRY_CHANGE = 'geometrychange';

function overlayOf(): EventTarget | undefined {
  const overlay: unknown = Reflect.get(navigator, 'windowControlsOverlay');
  return overlay instanceof EventTarget ? overlay : undefined;
}

function subscribe(listener: () => void): () => void {
  const overlay = overlayOf();
  overlay?.addEventListener(GEOMETRY_CHANGE, listener);
  return () => overlay?.removeEventListener(GEOMETRY_CHANGE, listener);
}

function isVisible(): boolean {
  const overlay = overlayOf();
  return overlay !== undefined && Reflect.get(overlay, 'visible') === true;
}

/**
 * 窗口上有没有系统的红绿灯（需求 0197）：Mac 客户端不全屏时有；全屏、浏览器页面里没有。有的时候才画左上角那块
 * 和顶边那条拖窗口的细条，浮岛、放大的卡、画布的「一屏」才让开它。
 */
export function useHasWindowControls(): boolean {
  return useSyncExternalStore(subscribe, isVisible);
}

/**
 * 窗口服务 `openatelier.shell/window` 的实现（需求 0273）：顶上红绿灯那一条有红绿灯时是 {@link TRAFFIC_BAND}，全屏、浏览器
 * 页面里是 0。
 */
export function windowServiceOf(): WindowApi {
  return {
    controlsBand: () => (isVisible() ? TRAFFIC_BAND : 0),
    subscribe,
  };
}
