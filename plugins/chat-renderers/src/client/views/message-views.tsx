import { IconButton, Markdown, useText, type ChatItemViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { Disclosure } from './disclosure.tsx';
import styles from './views.module.css';

const COPY_ICON = 'copy';
const COPY_ICON_SIZE = 12;
const THINKING_ICON = 'brain';

/** 自己发的消息：右边的气泡，悬停出「复制」。 */
export function UserMessageView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, actions } = props;
  if (item.kind !== 'message.user') {
    return null;
  }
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
      <div className={styles.bubble}>{item.data.text}</div>
    </div>
  );
}

/** 回复：Markdown；正在出字时末尾一个闪的光标。 */
export function AssistantMessageView(props: ChatItemViewProps): ReactNode {
  const { item, isStreaming } = props;
  if (item.kind !== 'message.assistant') {
    return null;
  }
  return (
    <div className={styles.assistant}>
      <Markdown text={item.data.text} />
      {isStreaming ? <span className={styles.caret} /> : null}
    </div>
  );
}

/** 思考：折成一行，正在想时一行扫光的「在思考…」；点开看全文。 */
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
  return (
    <Disclosure
      icon={THINKING_ICON}
      summary={summary}
      isExpanded={isExpanded}
      onToggle={(next) => actions.setExpanded(next)}
    >
      <div className={styles.thinkingText}>{item.data.text}</div>
    </Disclosure>
  );
}
