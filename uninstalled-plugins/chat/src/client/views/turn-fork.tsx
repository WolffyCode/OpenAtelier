import { formatMessage, type Cursor } from '@openatelier/sdk';
import { Icon, useKeyboardSettings, useText } from '@openatelier/ui';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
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
 * 还在跑的那一轮上不给边界，带的是到此刻为止的全部。分着的时候（模型说的）这个按钮灰着、图标转着。
 */
export function TurnFork(props: {
  readonly boundary: Cursor | null;
  readonly isRunning: boolean;
  readonly isForking: boolean;
  /** 派发分叉命令；命令一轮到就回来（那时这一处已经写进模型），交回的 Promise 不会失败。 */
  readonly onFork: (boundary: Cursor | null, isNewCard: boolean) => Promise<void>;
}): ReactNode {
  const text = useText(chatMessages);
  const { platform } = useKeyboardSettings();
  const { boundary, isForking, onFork } = props;
  // 点了、命令还排在别的命令后面：视图自己的瞬时标记（跟「已拷贝」的勾一类），点下就灰，轮到命令时交给模型的状态
  const [isQueued, setQueued] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const fork = (event: MouseEvent) => {
    setQueued(true);
    void onFork(boundary, event.altKey).then(() => {
      if (isMountedRef.current) {
        setQueued(false);
      }
    });
  };
  const isBusy = isForking || isQueued;
  const besideKey = platform === MAC ? OPTION_KEY : ALT_KEY;
  return (
    <button
      type={PLAIN_BUTTON}
      className={chatStyles.footerButton}
      title={formatMessage(text.forkHint, { key: besideKey })}
      disabled={isBusy}
      onClick={fork}
    >
      <span className={isBusy ? styles.forking : undefined}>
        <Icon name={FORK_ICON} size={ICON_SIZE} />
      </span>
      <span className={chatStyles.footerLabel}>
        {props.isRunning ? text.forkToNow : text.forkTurn}
      </span>
    </button>
  );
}
