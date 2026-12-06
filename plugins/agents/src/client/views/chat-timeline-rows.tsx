import { formatMessage, type ChatRenderScope, type ChatSessionInfo } from '@openatelier/sdk';
import { ChatItemSlot, Icon, joinClassNames, useText } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { chatItemOf } from '../models/chat-session.ts';
import {
  isLocalMessage,
  TOOL_SUMMARY_KINDS,
  type TimelineRow,
  type ToolSummary,
  type ToolSummaryKind,
} from '../models/chat-timeline.ts';
import styles from './chat.module.css';

/** 画一行要的东西：渲染范围、对话信息，以及展开、复制、停止。 */
export interface RowContext {
  readonly scope: ChatRenderScope;
  readonly session: ChatSessionInfo;
  /** 本地消息还没有提供方，用现在选的 CLI 补上。 */
  readonly provider: string;
  readonly expandedKeys: readonly string[];
  readonly steeredMessageIds: readonly string[];
  readonly onExpand: (key: string, isExpanded: boolean) => void;
  readonly onCopy: (text: string) => void;
  readonly onStop: () => void;
}

const SECOND_MS = 1000;
const SUMMARY_SEPARATOR = ' · ';
const DOT_SEPARATOR = '·';
const PLAIN_BUTTON = 'button';
const TOOL_ICON = 'wrench';
const CHEVRON = 'chevron-right';
const ICON_SIZE = 13;

const SUMMARY_TEXT: Readonly<Record<ToolSummaryKind, keyof ChatText>> = {
  read: 'toolsRead',
  search: 'toolsSearch',
  edit: 'toolsEdit',
  shell: 'toolsShell',
  other: 'toolsOther',
};

function summaryText(summary: ToolSummary, text: ChatText): string {
  return TOOL_SUMMARY_KINDS.flatMap((kind) => {
    const count = summary[kind];
    return count === undefined ? [] : [formatMessage(text[SUMMARY_TEXT[kind]], { n: count })];
  }).join(SUMMARY_SEPARATOR);
}

/** 每秒走一次的「现在」：运行中的计时用。 */
function useNow(isTicking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isTicking) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => clearInterval(timer);
  }, [isTicking]);
  return now;
}

function secondsBetween(from: number, to: number): number {
  return Math.max(0, Math.round((to - from) / SECOND_MS));
}

function ToolsRow(props: {
  readonly row: Extract<TimelineRow, { kind: 'tools' }>;
  readonly onExpand: RowContext['onExpand'];
}): ReactNode {
  const text = useText(chatMessages);
  const { row } = props;
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.toolsRow, row.isExpanded && styles.open)}
      aria-expanded={row.isExpanded}
      onClick={() => props.onExpand(row.key, !row.isExpanded)}
    >
      <Icon name={TOOL_ICON} size={ICON_SIZE} />
      {row.isRunning ? <span className={styles.sweep}>{text.toolsRunning}</span> : null}
      <span>{summaryText(row.summary, text)}</span>
      <span className={styles.chevron}>
        <Icon name={CHEVRON} size={ICON_SIZE} />
      </span>
    </button>
  );
}

function RunningFooter(props: {
  readonly startedAt: number;
  readonly onStop: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const now = useNow(true);
  return (
    <div className={styles.footer}>
      <span className={styles.dots} aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span>{formatMessage(text.turnTook, { seconds: secondsBetween(props.startedAt, now) })}</span>
      <button type={PLAIN_BUTTON} className={styles.linkButton} onClick={props.onStop}>
        {text.stop}
      </button>
    </div>
  );
}

function DoneFooter(props: {
  readonly row: Extract<TimelineRow, { kind: 'footer' }>;
  readonly onCopy: (text: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { row } = props;
  const [isCopied, setCopied] = useState(false);
  return (
    <div className={styles.footer}>
      <span>
        {formatMessage(text.turnTook, { seconds: secondsBetween(row.startedAt, row.endedAt) })}
      </span>
      <span aria-hidden>{DOT_SEPARATOR}</span>
      <button
        type={PLAIN_BUTTON}
        className={styles.linkButton}
        onClick={() => {
          props.onCopy(row.copyText);
          setCopied(true);
        }}
      >
        {isCopied ? text.copied : text.copyTurn}
      </button>
    </div>
  );
}

function ItemRow(props: {
  readonly row: Extract<TimelineRow, { kind: 'item' }>;
  readonly context: RowContext;
}): ReactNode {
  const text = useText(chatMessages);
  const { row, context } = props;
  const { item } = row;
  const messageId = item.kind === 'message.user' ? item.data.messageId : null;
  const isSteered = messageId !== null && context.steeredMessageIds.includes(messageId);
  return (
    <div className={joinClassNames(styles.itemRow, row.isNested && styles.nested)}>
      <ChatItemSlot
        scope={context.scope}
        item={chatItemOf(item, context.provider)}
        session={context.session}
        isStreaming={row.isStreaming}
        isExpanded={context.expandedKeys.includes(item.id)}
        actions={{
          copy: context.onCopy,
          setExpanded: (isExpanded) => context.onExpand(item.id, isExpanded),
        }}
      />
      {isLocalMessage(item) ? <div className={styles.itemNote}>{text.sending}</div> : null}
      {isSteered ? <div className={styles.itemNote}>{text.steered}</div> : null}
    </div>
  );
}

/** 时间线上的一行：一条条目（交给渲染器）、一组工具调用的摘要、或者每轮底下那一行。 */
export function TimelineRowView(props: {
  readonly row: TimelineRow;
  readonly context: RowContext;
}): ReactNode {
  const { row, context } = props;
  if (row.kind === 'tools') {
    return <ToolsRow row={row} onExpand={context.onExpand} />;
  }
  if (row.kind === 'item') {
    return <ItemRow row={row} context={context} />;
  }
  if (row.isRunning) {
    return <RunningFooter startedAt={row.startedAt} onStop={context.onStop} />;
  }
  return <DoneFooter row={row} onCopy={context.onCopy} />;
}

/** 时间线顶上：还有更早的、正在加载、或者对话从这里开始。 */
export function OlderNotice(props: {
  readonly hasOlder: boolean;
  readonly isLoading: boolean;
}): ReactNode {
  const text = useText(chatMessages);
  if (props.isLoading) {
    return <div className={styles.older}>{text.loadingOlder}</div>;
  }
  return (
    <div className={styles.older}>
      {props.hasOlder ? text.olderAvailable : text.conversationStart}
    </div>
  );
}
