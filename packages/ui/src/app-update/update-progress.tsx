import type { ReactNode } from 'react';
import { joinClassNames } from '../controls.tsx';
import styles from './update-progress.module.css';

const PROGRESS_ROLE = 'progressbar';
const PERCENT = 100;

/**
 * 下载更新的进度条（需求 0288）：浮岛的更新面板和设置的「关于」都画它。多宽由放它的地方定（`className`），这里只管样子和读屏。
 */
export function UpdateProgressBar(props: {
  readonly percent: number;
  readonly className?: string | undefined;
}): ReactNode {
  const { percent } = props;
  return (
    <span
      className={joinClassNames(styles.progress, props.className)}
      role={PROGRESS_ROLE}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={PERCENT}
    >
      <span
        className={styles.progressFill}
        style={{ transform: `scaleX(${String(percent / PERCENT)})` }}
      />
    </span>
  );
}
