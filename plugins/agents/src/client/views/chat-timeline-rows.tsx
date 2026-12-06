import { formatMessage, type ChatRenderScope, type ChatSessionInfo } from '@openatelier/sdk';
import { ChatItemSlot, Icon, joinClassNames, useText } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { durationPartsOf, type ChatActivity } from '../models/chat-activity.ts';
import { chatItemOf } from '../models/chat-session.ts';
import {
  isLocalMessage,
  TOOL_SUMMARY_KINDS,
  type TimelineRow,
  type ToolSummary,
  type ToolSummaryKind,
} from '../models/chat-timeline.ts';
import { ChatChanges } from './chat-changes.tsx';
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
const COPIED_MS = 1500;
const SUMMARY_SEPARATOR = ' · ';
const PLAIN_BUTTON = 'button';
const CHEVRON = 'chevron-right';
const COPY_ICON = 'copy';
const CHECK_ICON = 'check';
const STOP_ICON = 'square';
const ICON_SIZE = 13;
const KIND_ICON_SIZE = 12;
const STOP_SIZE = 9;
const STOP_KEY = 'Esc';

const KIND_ICONS: Readonly<Record<ToolSummaryKind, string>> = {
  read: 'file-text',
  search: 'search',
  edit: 'pencil',
  shell: 'square-terminal',
  other: 'wrench',
};

const ACTIVITY_TEXT: Readonly<Record<ChatActivity, keyof ChatText>> = {
  starting: 'activityStarting',
  thinking: 'activityThinking',
  replying: 'activityReplying',
  reading: 'activityReading',
  searching: 'activitySearching',
  editing: 'activityEditing',
  running: 'activityRunning',
  delegating: 'activityDelegating',
  working: 'activityWorking',
  waiting: 'waitingBelow',
};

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

function durationText(milliseconds: number, text: ChatText): string {
  const parts = durationPartsOf(milliseconds);
  if (parts.unit === 'seconds') {
    return formatMessage(text.durationSeconds, { seconds: parts.seconds });
  }
  if (parts.unit === 'minutes') {
    const { minutes, seconds } = parts;
    return formatMessage(text.durationMinutes, { minutes, seconds });
  }
  return formatMessage(text.durationHours, { hours: parts.hours, minutes: parts.minutes });
}

/** 一组工具调用：用到的几类图标、「读了 2 个文件 · 改了 1 个文件」，在跑时字上扫光；点开看每一步。 */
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
      {TOOL_SUMMARY_KINDS.filter((kind) => row.summary[kind] !== undefined).map((kind) => (
        <span key={kind} className={styles.kindIcon}>
          <Icon name={KIND_ICONS[kind]} size={KIND_ICON_SIZE} />
        </span>
      ))}
      <span className={joinClassNames(row.isRunning && styles.sweep)}>
        {summaryText(row.summary, text)}
      </span>
      {row.failedCount === 0 ? null : (
        <span className={styles.failedSteps}>
          {formatMessage(text.toolsFailed, { n: row.failedCount })}
        </span>
      )}
      <span className={styles.chevron}>
        <Icon name={CHEVRON} size={ICON_SIZE} />
      </span>
    </button>
  );
}

/** 还在跑的那一轮底下：此刻在做什么、过了多久、停止。 */
function RunningFooter(props: {
  readonly activity: ChatActivity;
  readonly startedAt: number;
  readonly onStop: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const now = useNow(true);
  const isWaiting = props.activity === 'waiting';
  return (
    <div className={joinClassNames(styles.footer, isWaiting && styles.waiting)}>
      <span className={styles.orbit} aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span className={joinClassNames(!isWaiting && styles.sweep)}>
        {text[ACTIVITY_TEXT[props.activity]]}
      </span>
      <span className={styles.elapsed}>{durationText(now - props.startedAt, text)}</span>
      <button type={PLAIN_BUTTON} className={styles.footerButton} onClick={props.onStop}>
        <Icon name={STOP_ICON} size={STOP_SIZE} />
        {text.stop}
        {isWaiting ? null : <kbd className={styles.key}>{STOP_KEY}</kbd>}
      </button>
    </div>
  );
}

/** 说完的一轮底下：复制、工作了多久。 */
function DoneFooter(props: {
  readonly row: Extract<TimelineRow, { kind: 'footer' }>;
  readonly onCopy: (text: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { row } = props;
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const duration = durationText(row.endedAt - row.startedAt, text);
  return (
    <div className={joinClassNames(styles.footer, styles.done)}>
      {row.copyText === '' ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.footerButton}
          title={text.copyTurnHint}
          onClick={() => {
            props.onCopy(row.copyText);
            setCopied(true);
          }}
        >
          <Icon name={isCopied ? CHECK_ICON : COPY_ICON} size={ICON_SIZE} />
          {isCopied ? text.copied : text.copyTurn}
        </button>
      )}
      <span className={styles.worked}>{formatMessage(text.turnTook, { duration })}</span>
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

/** 时间线上的一行：一条条目（交给渲染器）、一组工具调用的摘要、这一轮改过的文件、或者每轮底下那一行。 */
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
  if (row.kind === 'changes') {
    return (
      <ChatChanges
        changes={row.changes}
        cwd={context.session.cwd}
        openPaths={context.expandedKeys}
        keyPrefix={row.key}
        onExpand={context.onExpand}
      />
    );
  }
  if (row.activity !== null) {
    return (
      <RunningFooter activity={row.activity} startedAt={row.startedAt} onStop={context.onStop} />
    );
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
