import { formatMessage, type Cursor } from '@openatelier/sdk';
import { Icon, useKeyboardSettings, useText } from '@openatelier/ui';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import chatStyles from './chat.module.css';
import styles from './turn-tools.module.css';

const PLAIN_BUTTON = 'button';
const FORK_ICON = 'git-branch';
const ICON_SIZE = 13;
const MAC = 'mac';
const OPTION_KEY = '⌥';
const ALT_KEY = 'Alt';

/**
 * 一轮末尾的「分叉」：开一个带着到这里为止的记录的新对话。按住 ⌥ 点是在旁边新开一张卡。
 * 还在跑的那一轮上不给边界，带的是到此刻为止的全部。
 */
export function TurnFork(props: {
  readonly boundary: Cursor | null;
  readonly isRunning: boolean;
  readonly onFork: (boundary: Cursor | null, isNewCard: boolean) => Promise<void>;
}): ReactNode {
  const text = useText(chatMessages);
  const { platform } = useKeyboardSettings();
  const [isForking, setForking] = useState(false);
  const { boundary, onFork } = props;
  const fork = (event: MouseEvent) => {
    setForking(true);
    void onFork(boundary, event.altKey).finally(() => setForking(false));
  };
  const besideKey = platform === MAC ? OPTION_KEY : ALT_KEY;
  return (
    <button
      type={PLAIN_BUTTON}
      className={chatStyles.footerButton}
      title={formatMessage(text.forkHint, { key: besideKey })}
      disabled={isForking}
      onClick={fork}
    >
      <span className={isForking ? styles.forking : undefined}>
        <Icon name={FORK_ICON} size={ICON_SIZE} />
      </span>
      {props.isRunning ? text.forkToNow : text.forkTurn}
    </button>
  );
}
