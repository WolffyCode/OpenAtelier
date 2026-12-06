import { formatMessage } from '@openatelier/sdk';
import { Icon, IconButton, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import type { ForkNotice } from '../models/chat-view-model.ts';
import styles from './composer.module.css';

const FORK_ICON = 'git-branch';
const DROP_ICON = 'x';
const ICON_SIZE = 13;

/** 分叉来的草稿，输入框上方写它带着原对话的几条记录；点 ✕ 不带了，照常发。 */
export function ForkNoticeView(props: {
  readonly notice: ForkNotice | null;
  readonly onDrop: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { notice } = props;
  if (notice === null) {
    return null;
  }
  const { title, itemCount } = notice;
  const line =
    title === null
      ? formatMessage(text.forkFromUnknown, { n: itemCount })
      : formatMessage(text.forkFrom, { title, n: itemCount });
  return (
    <div className={styles.forkNotice}>
      <Icon name={FORK_ICON} size={ICON_SIZE} />
      <span className={styles.forkNoticeText}>{line}</span>
      <IconButton
        icon={DROP_ICON}
        iconSize={ICON_SIZE}
        label={text.forkDrop}
        onClick={props.onDrop}
      />
    </div>
  );
}
