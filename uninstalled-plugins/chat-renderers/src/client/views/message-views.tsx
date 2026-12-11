import {
  IconButton,
  joinClassNames,
  Markdown,
  useText,
  type ChatItemViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { ItemActionsProvider } from './content-tags.tsx';
import { Disclosure } from './disclosure.tsx';
import { REPLY_PARTS } from './reply-parts.tsx';
import styles from './views.module.css';

const PLAIN_BUTTON = 'button';
const COPY_ICON = 'copy';
const COPY_ICON_SIZE = 12;
const THINKING_ICON = 'brain';

// 正在想时只露三行，取最后这么多字就够填满
const PEEK_LENGTH = 600;
// 超过这么多行或这么多字就先收起
const LONG_LINES = 8;
const LONG_LENGTH = 300;

/** 一句话长到要先收起。 */
function isLongMessage(value: string): boolean {
  return value.length > LONG_LENGTH || value.split('\n').length > LONG_LINES;
}

/** 自己发的消息：右边的气泡，悬停出「复制」；太长的先收起，点「展开」看全部。 */
export function UserMessageView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, actions, isExpanded } = props;
  if (item.kind !== 'message.user') {
    return null;
  }
  const isLong = isLongMessage(item.data.text);
  const isFolded = isLong && !isExpanded;
  return (
    <div className={styles.user}>
      <div className={styles.userActions}>
        <IconButton
          icon={COPY_ICON}
          label={text.copy}
          iconSize={COPY_ICON_SIZE}
          onClick={() => actions.copy(item.data.text)}
        />
      </div>
      <div className={joinClassNames(styles.bubble, isFolded && styles.folded)}>
        {item.data.text}
      </div>
      {isLong ? (
        <div className={styles.foldLine}>
          <button
            type={PLAIN_BUTTON}
            className={styles.foldButton}
            aria-expanded={isExpanded}
            onClick={() => actions.setExpanded(!isExpanded)}
          >
            {isExpanded ? text.showLess : text.showAll}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** 回复：Markdown，文件、网页、表格、图各有样子；正在出字时新词淡入，末尾一个闪的光标。 */
export function AssistantMessageView(props: ChatItemViewProps): ReactNode {
  const { item, isStreaming, actions } = props;
  if (item.kind !== 'message.assistant') {
    return null;
  }
  return (
    <ItemActionsProvider value={actions}>
      <Markdown
        text={item.data.text}
        className={styles.assistant ?? ''}
        parts={REPLY_PARTS}
        isLive={isStreaming}
      />
    </ItemActionsProvider>
  );
}

/** 思考：想完折成一行；正在想时字上扫光，下面露着最近几句；点开看全文。 */
export function ReasoningView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, isStreaming, isExpanded, actions } = props;
  if (item.kind !== 'reasoning') {
    return null;
  }
  const summary = isStreaming ? (
    <span className={styles.sweep}>{text.thinking}</span>
  ) : (
    <span>{text.thought}</span>
  );
  const peek = (
    <div className={styles.thinkingPeek}>
      <div className={styles.thinkingText}>{item.data.text.trimEnd().slice(-PEEK_LENGTH)}</div>
    </div>
  );
  return (
    <Disclosure
      icon={THINKING_ICON}
      summary={summary}
      peek={isStreaming ? peek : null}
      isExpanded={isExpanded}
      onToggle={(next) => actions.setExpanded(next)}
    >
      <div className={styles.thinkingText}>{item.data.text}</div>
    </Disclosure>
  );
}
