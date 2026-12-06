import { formatMessage, type Subagent, type SubagentTimeline } from '@openatelier/sdk';
import { ChatItemSlot, Icon, joinClassNames, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { chatItemOf } from '../models/chat-session.ts';
import type { SubagentRow } from '../models/subagents.ts';
import type { RowContext } from './chat-timeline-rows.tsx';
import styles from './subagent.module.css';

const PLAIN_BUTTON = 'button';
const BOT_ICON = 'bot';
const CHEVRON = 'chevron-right';
const ICON_SIZE = 13;
const INDENT = 18;

const STATUS_TEXT: Readonly<Record<Subagent['status'], keyof ChatText>> = {
  running: 'subagentRunning',
  completed: 'subagentDone',
  failed: 'subagentFailed',
  canceled: 'subagentCanceled',
};

function StatusMark(props: { readonly status: Subagent['status'] }): ReactNode {
  const text = useText(chatMessages);
  const { status } = props;
  if (status === 'running') {
    return <span className={styles.spinner} aria-label={text.subagentRunning} />;
  }
  const marks = { completed: '✓', failed: '✕', canceled: '–' } as const;
  const tone = status === 'failed' ? styles.failed : styles.quiet;
  return (
    <span className={joinClassNames(styles.mark, tone)} aria-label={text[STATUS_TEXT[status]]}>
      {marks[status]}
    </span>
  );
}

/** 展开以后：它自己的过程，用主对话同一套渲染器画。还没拿到、不在了时写一句。 */
function SubagentProcess(props: {
  readonly timeline: SubagentTimeline | undefined;
  readonly context: RowContext;
}): ReactNode {
  const text = useText(chatMessages);
  const { timeline, context } = props;
  if (timeline === undefined || timeline.sync === 'loading') {
    return <div className={styles.note}>{text.subagentLoading}</div>;
  }
  if (timeline.sync === 'error') {
    return <div className={styles.note}>{text.subagentGone}</div>;
  }
  const { items } = timeline.window;
  if (items.length === 0) {
    return <div className={styles.note}>{text.subagentEmpty}</div>;
  }
  return items.map((item) => (
    <div key={item.id} className={styles.step}>
      <ChatItemSlot
        scope={context.scope}
        item={chatItemOf(item, context.provider)}
        session={context.session}
        isStreaming={false}
        isExpanded={context.expandedKeys.includes(item.id)}
        actions={{
          copy: context.onCopy,
          setExpanded: (isExpanded) => context.onExpand(item.id, isExpanded),
        }}
      />
    </div>
  ));
}

function SubagentLine(props: {
  readonly row: SubagentRow;
  readonly context: RowContext;
}): ReactNode {
  const text = useText(chatMessages);
  const { row, context } = props;
  const { subagent } = row;
  const isOpen = context.watchedSubagentIds.includes(subagent.id);
  const title = subagent.title ?? subagent.description ?? text.subagentUnnamed;
  // 标题已经用掉工具调用上的说明时，补充说明那一格就别再重复一遍
  const isTitleFromDescription = subagent.title === null;
  const note = subagent.subtitle ?? (isTitleFromDescription ? null : subagent.description);
  return (
    <div style={{ marginLeft: row.depth * INDENT }}>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.line, isOpen && styles.open)}
        aria-expanded={isOpen}
        onClick={() => context.onWatchSubagent(subagent.id, !isOpen)}
      >
        <StatusMark status={subagent.status} />
        <span
          className={joinClassNames(styles.title, subagent.status === 'running' && styles.live)}
        >
          {title}
        </span>
        <span className={styles.subtitle}>{note ?? ''}</span>
        <span className={styles.chevron}>
          <Icon name={CHEVRON} size={ICON_SIZE} />
        </span>
      </button>
      {isOpen ? (
        <div className={styles.process}>
          <SubagentProcess timeline={context.subagentTimelines[subagent.id]} context={context} />
        </div>
      ) : null}
    </div>
  );
}

/** 一条工具调用起的子 agent：一个一行，点开看它自己的过程。只能看。 */
export function SubagentCard(props: {
  readonly rows: readonly SubagentRow[];
  readonly context: RowContext;
}): ReactNode {
  const text = useText(chatMessages);
  const { rows } = props;
  const runningCount = rows.filter((row) => row.subagent.status === 'running').length;
  const note =
    runningCount === 0
      ? formatMessage(text.subagentCount, { n: rows.length })
      : formatMessage(text.subagentRunningCount, { n: runningCount });
  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <Icon name={BOT_ICON} size={ICON_SIZE} />
        {text.subagentTitle}
        <span className={styles.count}>{note}</span>
      </div>
      {rows.map((row) => (
        <SubagentLine key={row.subagent.id} row={row} context={props.context} />
      ))}
    </div>
  );
}
