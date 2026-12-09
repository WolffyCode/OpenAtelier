import type { ReactNode } from 'react';
import styles from './window-chrome.module.css';
import { useHasWindowControls } from './window-controls.ts';

/**
 * 取代顶栏的窗口外层（需求 0197）：Mac 客户端不全屏时，左上角一块垫在系统红绿灯下面，顶边一条看不见的细条，两处拖窗口、
 * 双击放大；全屏和浏览器页面里没有红绿灯，两处都不画。
 */
export function WindowChrome(): ReactNode {
  const hasWindowControls = useHasWindowControls();
  if (!hasWindowControls) {
    return null;
  }
  return (
    <>
      <div className={styles.strip} data-window-drag-strip />
      {/* 拖动区收不到指针事件（Electron 文档），不写悬停提示 */}
      <div className={styles.chip} data-window-chip />
    </>
  );
}
