import { createContext, useContext } from 'react';

/**
 * 画布有没有被整窗的面板盖着（需求 0219：设置浮在压暗的画布上，画布不卸掉，但点不到、键盘走不进去）。盖着时画布不登记
 * 自己那几层快捷键、窗口上听的键（Esc 还原放大的卡）不做事：按键归盖在上面的面板。
 */
export const CanvasCoverContext = createContext(false);

export function useIsCanvasCovered(): boolean {
  return useContext(CanvasCoverContext);
}
