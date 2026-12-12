import {
  formatMessage,
  type ChatRenderScope,
  type ChatSessionInfo,
  type Cursor,
  type RewindMode,
  type Subagent,
} from '@openatelier/sdk';
import { ChatItemSlot, Icon, joinClassNames, useText } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { engineDurationMs, type ChatActivity } from '../models/chat-activity.ts';
import { isForkingAt } from '../models/chat-fork.ts';
import { chatItemOf } from '../models/chat-session.ts';
import {
  isLocalMessage,
  TOOL_SUMMARY_KINDS,
  type TimelineRow,
  type ToolSummary,
  type ToolSummaryKind,
} from '../models/chat-timeline.ts';
import type { RewindOptions } from '../models/rewind.ts';
import type { UploadedImages } from '../models/chat-attachments.ts';
import type { SubagentTimelines } from '../models/subagent-watch.ts';
import { ChatChanges } from './chat-changes.tsx';
import { subagentRowsOf } from '../models/subagents.ts';
import { SubagentCard } from './subagent-card.tsx';
import styles from './chat.module.css';
import { durationText, turnTookText, useNow } from './duration.ts';
import { RewindMenu } from './rewind-menu.tsx';
import { SentImages } from './sent-images.tsx';
import { TurnFork } from './turn-fork.tsx';
import { TurnStats } from './turn-stats.tsx';

/** 画一行要的东西：渲染范围、对话信息，以及展开、拷贝、停止。 */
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
  /** 哪些消息能撤回、能怎么撤。 */
  readonly rewind: RewindOptions;
  readonly onRewind: (messageId: string, mode: RewindMode) => void;
  /** 从这一轮分叉出一个新对话；不给边界就是分到此刻。 */
  readonly onFork: (boundary: Cursor | null, isNewCard: boolean) => Promise<void>;
  /** 正在分叉的那几处，见模型的 `forkingBoundaries`。 */
  readonly forkingBoundaries: readonly (Cursor | null)[];
  /** 已归档、只读的对话上不出分叉。 */
  readonly canFork: boolean;
  /** 已经读回来的图片，自己发过的图按这个画。 */
  readonly images: UploadedImages;
  readonly onReadImage: (path: string) => void;
  /** 这个对话的子 agent；没订到时为 `null`。 */
  readonly subagents: readonly Subagent[] | null;
  /** 展开着的子 agent 的 id。 */
  readonly watchedSubagentIds: readonly string[];
  readonly subagentTimelines: SubagentTimelines;
  readonly onWatchSubagent: (subagentId: string, isWatched: boolean) => void;
}

const COPIED_MS = 1500;
/** 引擎的回合统计里「用时」那一项的名字。 */
const ELAPSED = 'Elapsed';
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

/** 一组工具调用：用到的几类图标、「读了 2 个文件 · 编辑了 1 次」，在跑时字上扫光；点开看每一步。 */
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
  readonly context: RowContext;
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
      <span className={joinClassNames(styles.activity, !isWaiting && styles.sweep)}>
        {text[ACTIVITY_TEXT[props.activity]]}
      </span>
      <span className={styles.elapsed}>{durationText(now - props.startedAt, text)}</span>
      <button
        type={PLAIN_BUTTON}
        className={styles.footerButton}
        title={isWaiting ? text.stop : formatMessage(text.stopHint, { key: STOP_KEY })}
        onClick={props.onStop}
      >
        <Icon name={STOP_ICON} size={STOP_SIZE} />
        <span className={styles.footerLabel}>{text.stop}</span>
        {isWaiting ? null : (
          <kbd className={joinClassNames(styles.key, styles.footerLabel)}>{STOP_KEY}</kbd>
        )}
      </button>
      {props.context.canFork ? (
        <TurnFork
          boundary={null}
          isRunning
          isForking={isForkingAt(props.context.forkingBoundaries, null)}
          onFork={props.context.onFork}
        />
      ) : null}
    </div>
  );
}

/** 说完的一轮底下：拷贝、统计、工作了多久。 */
function DoneFooter(props: {
  readonly row: Extract<TimelineRow, { kind: 'footer' }>;
  readonly onCopy: (text: string) => void;
  readonly context: RowContext;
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
  // 引擎量的用时更准：条目的时间是它写出来的时间，不含最后一条写了多久
  const elapsed = row.metrics.find((metric) => metric.label === ELAPSED)?.value;
  const measured = elapsed === undefined ? null : engineDurationMs(elapsed);
  const took = turnTookText(measured ?? row.endedAt - row.startedAt, text);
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
      <TurnStats metrics={row.metrics} />
      {props.context.canFork ? (
        <TurnFork
          boundary={row.boundary}
          isRunning={false}
          isForking={isForkingAt(props.context.forkingBoundaries, row.boundary)}
          onFork={props.context.onFork}
        />
      ) : null}
      <span className={styles.worked}>{took}</span>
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
  // 本地消息（还没回声的）没有这一项
  const sentImages = item.kind === 'message.user' ? (item.data.images ?? []) : [];
  return (
    <div className={joinClassNames(styles.itemRow, row.isNested && styles.nested)}>
      <SentImages images={sentImages} loaded={context.images} onRead={context.onReadImage} />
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
      {messageId !== null && context.rewind.messageIds.has(messageId) ? (
        <RewindMenu
          modes={context.rewind.modes}
          isLatest={messageId === context.rewind.latestMessageId}
          onRewind={(mode) => context.onRewind(messageId, mode)}
        />
      ) : null}
    </div>
  );
}

/** 同一批起子 agent 的那几条工具调用：有子 agent 就画成一张卡，没有（还没订到、没起出来）就照旧一条画一行。 */
function SubagentRow(props: {
  readonly row: Extract<TimelineRow, { kind: 'subagents' }>;
  readonly context: RowContext;
}): ReactNode {
  const { row, context } = props;
  const callIds = row.calls.map((call) => call.data.callId);
  const rows = subagentRowsOf(callIds, context.subagents);
  if (rows.length > 0) {
    return <SubagentCard rows={rows} context={context} />;
  }
  return row.calls.map((call) => (
    <ItemRow
      key={call.id}
      row={{ kind: 'item', key: call.id, item: call, isStreaming: false, isNested: false }}
      context={context}
    />
  ));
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
  if (row.kind === 'subagents') {
    return <SubagentRow row={row} context={context} />;
  }
  if (row.kind === 'changes') {
    return (
      <ChatChanges
        changes={row.changes}
        bases={context.session}
        openPaths={context.expandedKeys}
        keyPrefix={row.key}
        onExpand={context.onExpand}
      />
    );
  }
  if (row.activity !== null) {
    return (
      <RunningFooter
        activity={row.activity}
        startedAt={row.startedAt}
        onStop={context.onStop}
        context={context}
      />
    );
  }
  return <DoneFooter row={row} onCopy={context.onCopy} context={context} />;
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
