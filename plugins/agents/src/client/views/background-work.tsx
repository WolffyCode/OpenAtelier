import { formatMessage, type BackgroundWorkItem } from '@openatelier/sdk';
import { Icon, joinClassNames, subtleScrollbar, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { durationText, useNow } from './duration.ts';
import styles from './turn-tools.module.css';

const PLAIN_BUTTON = 'button';
const CHEVRON = 'chevron-right';
const ICON_SIZE = 13;
const KIND_ICONS: Readonly<Record<string, string>> = {
  shell: 'square-terminal',
  monitor: 'monitor',
};
const OTHER_ICON = 'workflow';

function WorkRow(props: {
  readonly item: BackgroundWorkItem;
  readonly now: number;
  readonly onStop: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { item, now } = props;
  const name = item.command ?? item.description ?? text.backgroundUnnamed;
  return (
    <div className={styles.work}>
      <Icon name={KIND_ICONS[item.kind] ?? OTHER_ICON} size={ICON_SIZE} />
      <span className={styles.workName} title={name}>
        {name}
      </span>
      <span className={styles.workTime}>
        {durationText(now - Date.parse(item.startedAt), text)}
      </span>
      {item.canStop ? (
        <button type={PLAIN_BUTTON} className={styles.quietButton} onClick={props.onStop}>
          {text.backgroundStop}
        </button>
      ) : null}
    </div>
  );
}

/** 输入框上方：「2 个后台任务在跑」，点开一条一行，写着哪条命令、跑了多久，能停的给「停止」。没有时不出现。 */
export function BackgroundWork(props: {
  readonly items: readonly BackgroundWorkItem[];
  readonly onStop: (itemId: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { items } = props;
  const [isOpen, setOpen] = useState(false);
  const now = useNow(isOpen && items.length > 0);
  if (items.length === 0) {
    return null;
  }
  return (
    <div className={styles.background}>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.backgroundHead, isOpen && styles.open)}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <span className={styles.pulse} aria-hidden />
        {formatMessage(text.backgroundRunning, { n: items.length })}
        <span className={styles.chevron}>
          <Icon name={CHEVRON} size={ICON_SIZE} />
        </span>
      </button>
      {isOpen ? (
        <div className={joinClassNames(styles.works, subtleScrollbar)}>
          {items.map((item) => (
            <WorkRow key={item.id} item={item} now={now} onStop={() => props.onStop(item.id)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
