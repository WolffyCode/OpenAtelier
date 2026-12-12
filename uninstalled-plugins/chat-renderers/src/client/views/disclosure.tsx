import { Icon, joinClassNames } from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './views.module.css';

const PLAIN_BUTTON = 'button';
const CHEVRON = 'chevron-right';
const ROW_ICON_SIZE = 13;
const CHEVRON_SIZE = 11;

/**
 * 折起来的一行：图标、摘要、右边的箭头；点了展开或收起，展开的内容画在下面、左边一条细线。没展开时下面可以先露
 * 一点（`peek`）：正在想的最近几句、正在跑的命令的最后几行。展开没有记在 agent对话框上（几处打开各记各的）。
 */
export function Disclosure(props: {
  readonly icon: string;
  readonly summary: ReactNode;
  readonly peek?: ReactNode;
  readonly isExpanded: boolean;
  readonly onToggle: (isExpanded: boolean) => void;
  readonly children: ReactNode;
}): ReactNode {
  const { icon, summary, peek = null, isExpanded, onToggle, children } = props;
  const shown = isExpanded ? children : peek;
  return (
    <div>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.row, isExpanded && styles.open)}
        aria-expanded={isExpanded}
        onClick={() => onToggle(!isExpanded)}
      >
        <Icon name={icon} size={ROW_ICON_SIZE} />
        {summary}
        <span className={styles.chevron}>
          <Icon name={CHEVRON} size={CHEVRON_SIZE} />
        </span>
      </button>
      {shown === null ? null : <div className={styles.fold}>{shown}</div>}
    </div>
  );
}
