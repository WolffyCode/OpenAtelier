import { joinClassNames } from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './controls.module.css';

const SHORTEST = 4;
const GROWTH = 8;

/** 强度的小格子：一共几档、到第几档。 */
export function StrengthBars(props: { readonly level: number; readonly count: number }): ReactNode {
  const { level, count } = props;
  const step = GROWTH / Math.max(1, count - 1);
  return (
    <span className={styles.bars} aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <i
          key={index}
          className={joinClassNames(index <= level && styles.filled)}
          style={{ height: SHORTEST + index * step }}
        />
      ))}
    </span>
  );
}
