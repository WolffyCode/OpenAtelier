import { Icon } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useUi } from '../ui-store.ts';
import styles from './overlay.module.css';

const STATUS_ROLE = 'status';
const ICON_BY_TONE = { info: 'circle-alert', warn: 'triangle-alert' } as const;

/** 底部的提示，几秒后自己消失。 */
export function Toasts(): ReactNode {
  const toasts = useUi((state) => state.toasts);
  return (
    <div className={styles.toasts} role={STATUS_ROLE}>
      {toasts.map((toast) => (
        <div key={toast.id} className={styles.toast} data-tone={toast.tone}>
          <Icon name={ICON_BY_TONE[toast.tone]} size={14} />
          <span className={styles.toastText}>{toast.text}</span>
        </div>
      ))}
    </div>
  );
}
