import { Icon } from '@openatelier/ui';
import type { ReactNode } from 'react';
import type { Box } from '../island/island-geometry.ts';
import { useUi } from '../ui-store.ts';
import styles from './overlay.module.css';

const STATUS_ROLE = 'status';
const BUTTON_TYPE = 'button';
const ICON_BY_TONE = { info: 'circle-alert', warn: 'triangle-alert' } as const;
const TOP = 'top';
const BOTTOM = 'bottom';
// 提示在窗口底部正中占的那一块（离底 40、最宽约 480、高约 80）：浮岛的框碰到它就把提示挪到上边正中（设计第 10.5 节第 15 条）
const BOTTOM_BAND_HEIGHT = 120;
const BOTTOM_BAND_HALF_WIDTH = 240;
const HALF = 2;

function isBlockingBottomCenter(island: Box | null): boolean {
  if (island === null) {
    return false;
  }
  const center = window.innerWidth / HALF;
  const isInBottomBand = island.y + island.height > window.innerHeight - BOTTOM_BAND_HEIGHT;
  const isAcrossCenter =
    island.x < center + BOTTOM_BAND_HALF_WIDTH &&
    island.x + island.width > center - BOTTOM_BAND_HALF_WIDTH;
  return isInBottomBand && isAcrossCenter;
}

/** 底部的提示，几秒后自己消失；带按钮的（「撤销」）点了就做、提示随即消失。浮岛停在下边正中时挪到上边正中。 */
export function Toasts(): ReactNode {
  const toasts = useUi((state) => state.toasts);
  const dismissToast = useUi((state) => state.dismissToast);
  const isAtTop = useUi((state) => isBlockingBottomCenter(state.islandBox));
  return (
    <div className={styles.toasts} role={STATUS_ROLE} data-edge={isAtTop ? TOP : BOTTOM}>
      {toasts.map((toast) => (
        <div key={toast.id} className={styles.toast} data-tone={toast.tone}>
          <Icon name={ICON_BY_TONE[toast.tone]} size={14} />
          <span className={styles.toastText}>{toast.text}</span>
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
