import { formatMessage } from '@openatelier/sdk';
import { Icon, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { ArchivedHeader } from '../models/tree-archived.ts';
import styles from './tree.module.css';

const TOP_ICON = 15;
const CHIP_ICON = 12;
const PLAIN_BUTTON = 'button';
const BACK_ICON = 'chevron-left';
const CLEAR_ICON = 'x';

/** 已归档视图顶上：「‹ 已归档 N 个」点了回到列表；只看一处时旁边「只看 xx ×」，点 × 看全部。 */
export function ArchivedHeaderBar(props: {
  readonly header: ArchivedHeader;
  readonly onBack: () => void;
  readonly onShowAll: () => void;
}): ReactNode {
  const { header } = props;
  const text = useText(treeMessages);
  return (
    <div className={styles.top}>
      <button
        type={PLAIN_BUTTON}
        className={styles.topButton}
        title={text.backToList}
        onClick={props.onBack}
      >
        <Icon name={BACK_ICON} size={TOP_ICON} />
        <span>{formatMessage(text.archivedTitle, { count: header.count })}</span>
      </button>
      {header.scope === null ? null : (
        <span className={styles.scopeChip}>
          <span>{formatMessage(text.onlyIn, { name: header.scope.name ?? text.chats })}</span>
          <button
            type={PLAIN_BUTTON}
            className={styles.miniButton}
            aria-label={text.showAllArchived}
            title={text.showAllArchived}
            onClick={props.onShowAll}
          >
            <Icon name={CLEAR_ICON} size={CHIP_ICON} />
          </button>
        </span>
      )}
    </div>
  );
}

/** 已归档视图里一个都没有时的那句话。 */
export function NoArchived(): ReactNode {
  const text = useText(treeMessages);
  return <div className={styles.noResults}>{text.noArchived}</div>;
}
