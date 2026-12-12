import { type PixelRect, avoidContract } from '@openatelier/sdk';
import { Icon, useDisplayText, useAvoid } from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useOverlays, type OverlayState } from './overlay-store.ts';
import styles from './overlay.module.css';
import { useShellService } from '../shell-service.ts';

const STATUS_ROLE = 'status';
const BUTTON_TYPE = 'button';
const ICON_BY_TONE = { info: 'info', warn: 'alert' } as const;
const TOP = 'top';
const BOTTOM = 'bottom';
// 提示离窗口底多远写在样式里（overlay.module.css 的 .toasts），这里读出来算它在底部时占哪一块
const BOTTOM_OFFSET_VAR = '--toast-bottom';
const HALF = 2;

/** 这一列提示停在底部正中时占的那一块（视口坐标）：按此刻这一列的宽高算。 */
function bottomBoxOf(column: HTMLElement): PixelRect {
  const { width, height } = column.getBoundingClientRect();
  const offset = Number.parseFloat(getComputedStyle(column).getPropertyValue(BOTTOM_OFFSET_VAR));
  return {
    x: (window.innerWidth - width) / HALF,
    y: window.innerHeight - offset - height,
    width,
    height,
  };
}

function boxesOverlap(first: PixelRect, second: PixelRect): boolean {
  const isApartHorizontally =
    first.x + first.width <= second.x || second.x + second.width <= first.x;
  const isApartVertically =
    first.y + first.height <= second.y || second.y + second.height <= first.y;
  return !isApartHorizontally && !isApartVertically;
}

/**
 * 提示放上边还是底部（设计第 10.5 节第 15 条）：浮岛真压到这几条提示在底部正中会占的那一块，才挪到上边正中。
 * 只看提示真占的那么宽：窄窗口里浮岛停在右下角、伸进了正中附近，提示短就照旧在底部。
 */
function useIsAtTop(
  columnRef: RefObject<HTMLDivElement | null>,
  toasts: OverlayState['toasts'],
): boolean {
  const avoid = useShellService(avoidContract);
  const island = useAvoid(avoid, (area) => area.box);
  const [isAtTop, setIsAtTop] = useState(false);
  useLayoutEffect(() => {
    const column = columnRef.current;
    const isBlocked =
      column !== null &&
      island !== null &&
      toasts.length > 0 &&
      boxesOverlap(bottomBoxOf(column), island);
    setIsAtTop(isBlocked);
  }, [columnRef, island, toasts]);
  return isAtTop;
}

/** 底部的提示，几秒后自己消失；带按钮的（「撤销」）点了就做、提示随即消失。浮岛压着它时挪到上边正中。 */
export function Toasts(): ReactNode {
  const toasts = useOverlays((state) => state.toasts);
  const display = useDisplayText();
  const dismissToast = useOverlays((state) => state.dismissToast);
  const columnRef = useRef<HTMLDivElement>(null);
  const isAtTop = useIsAtTop(columnRef, toasts);
  return (
    <div
      ref={columnRef}
      className={styles.toasts}
      role={STATUS_ROLE}
      data-edge={isAtTop ? TOP : BOTTOM}
    >
      {toasts.map((toast) => (
        <div key={toast.id} className={styles.toast} data-tone={toast.tone}>
          <Icon name={ICON_BY_TONE[toast.tone]} size={14} />
          <span className={styles.toastText}>{display(toast.text)}</span>
          {toast.action === undefined ? null : (
            <button
              type={BUTTON_TYPE}
              className={styles.toastAction}
              onClick={() => {
                dismissToast(toast.id);
                toast.action?.run();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
