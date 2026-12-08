import { formatMessage, type Subagent, type SubagentTimeline } from '@openatelier/sdk';
import { ChatItemSlot, Icon, joinClassNames, useText } from '@openatelier/ui';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { chatItemOf } from '../models/chat-session.ts';
import {
  subagentNameOf,
  tallyOf,
  type SubagentRow,
  type SubagentTally,
} from '../models/subagents.ts';
import type { RowContext } from './chat-timeline-rows.tsx';
import { durationText, useNow } from './duration.ts';
import styles from './subagent.module.css';

const PLAIN_BUTTON = 'button';
const BATCH_ICON = 'git-fork';
const CHEVRON = 'chevron-right';
const ICON_SIZE = 13;
const INDENT = 18;
// 每条分出去的线一个颜色，按顶层的先后取，它自己起的跟它同色。这是一组按序号区分的颜色，该用需求 0143 的
// 图表系列色 chart-1～chart-6；0143 合进来之前先留着原来的值
const LANE_COLORS = [
  '#61afef', // style-tokens: 等 0143 换成 chart-1
  '#c678dd', // style-tokens: 等 0143 换成 chart-2
  '#e5c07b', // style-tokens: 等 0143 换成 chart-3
  '#98c379', // style-tokens: 等 0143 换成 chart-4
  '#56b6c2', // style-tokens: 等 0143 换成 chart-5
  '#d19a66', // style-tokens: 等 0143 换成 chart-6
];
// 从主线往下，拐个弯接到这一行的中间
const BRANCH_PATH = 'M9 0V10Q9 20 19 20H27';
const BRANCH_VIEW_BOX = '0 0 26 40';

const STATUS_TEXT: Readonly<Record<Subagent['status'], keyof ChatText>> = {
  running: 'subagentRunning',
  completed: 'subagentDone',
  failed: 'subagentFailed',
  canceled: 'subagentCanceled',
};

/** 一个子 agent 的状态记号：在跑转圈，跑完打勾，失败打叉，被取消一横。 */
export function SubagentMark(props: { readonly status: Subagent['status'] }): ReactNode {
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

/** 干了多久：在跑的到现在，停下的到它最后一次变。 */
export function subagentElapsedOf(subagent: Subagent, now: number): number {
  const end = subagent.status === 'running' ? now : Date.parse(subagent.updatedAt);
  return Math.max(0, end - Date.parse(subagent.createdAt));
}

/** 卡头那句：照原型，一批里还有在干的、都干完了、有停下的各一种说法。 */
function batchTextOf(tally: SubagentTally, text: ChatText): string {
  const { total, running, done, stopped } = tally;
  if (running > 0) {
    const template = running === total ? text.subagentBatchStarted : text.subagentBatchLeft;
    return formatMessage(template, { n: running });
  }
  if (stopped === 0) {
    return formatMessage(text.subagentBatchDone, { n: total });
  }
  if (done === 0) {
    return formatMessage(text.subagentBatchStopped, { n: total });
  }
  return formatMessage(text.subagentBatchMixed, { done, stopped });
}

/** 主 agent 交给它的任务：它过程里的第一条。收着只露几行，点一下看全。 */
function TaskNote(props: { readonly task: string }): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.task, isOpen && styles.taskOpen)}
      aria-expanded={isOpen}
      onClick={() => setOpen(!isOpen)}
    >
      <span className={styles.taskText}>
        <span className={styles.taskLabel}>{text.subagentTask}</span>
        {props.task}
      </span>
    </button>
  );
}

/**
 * 展开以后：它自己的过程，用主对话同一套渲染器画。第一条是主 agent 交给它的任务，不画成自己说的话。
 * 还没拿到、不在了时写一句。
 */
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
  const [first, ...rest] = timeline.window.items;
  if (first === undefined) {
    return <div className={styles.note}>{text.subagentEmpty}</div>;
  }
  const isTask = first.kind === 'message.user';
  const steps = isTask ? rest : [first, ...rest];
  return (
    <>
      {isTask ? <TaskNote task={first.data.text} /> : null}
      {steps.map((item) => (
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
      ))}
    </>
  );
}

function laneStyleOf(color: string, depth: number): CSSProperties {
  const variables: Record<string, string> = {
    '--lane-color': color,
    marginLeft: `${String(depth * INDENT)}px`,
  };
  return variables;
}

/** 一条分出去的线：状态、名字、补充说明、干了多久，点开看它自己的过程。 */
function SubagentLane(props: {
  readonly row: SubagentRow;
  readonly color: string;
  readonly now: number;
  readonly context: RowContext;
}): ReactNode {
  const text = useText(chatMessages);
  const { row, context } = props;
  const { subagent } = row;
  const isOpen = context.watchedSubagentIds.includes(subagent.id);
  const name = subagentNameOf(subagent);
  return (
    <div
      className={styles.lane}
      data-status={subagent.status}
      style={laneStyleOf(props.color, row.depth)}
    >
      <svg className={styles.branch} viewBox={BRANCH_VIEW_BOX} aria-hidden>
        <path d={BRANCH_PATH} />
      </svg>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.line, isOpen && styles.open)}
        aria-expanded={isOpen}
        onClick={() => context.onWatchSubagent(subagent.id, !isOpen)}
      >
        <SubagentMark status={subagent.status} />
        <span className={styles.title}>{name.label ?? text.subagentUnnamed}</span>
        <span className={styles.subtitle}>{name.note ?? ''}</span>
        <span className={styles.elapsed}>
          {durationText(subagentElapsedOf(subagent, props.now), text)}
        </span>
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

// 顶层按先后取色，它自己起的跟着上一个顶层的
function laneColorsOf(rows: readonly SubagentRow[]): readonly string[] {
  let topIndex = -1;
  return rows.map((row) => {
    topIndex += row.depth === 0 ? 1 : 0;
    return LANE_COLORS[Math.max(0, topIndex) % LANE_COLORS.length] ?? '';
  });
}

/**
 * 同一批派出去的子 agent（照原型）：一句话说这一批怎么样了，下面每个从主线分出去一条线，在跑的线在流动，
 * 跑完变实线。点一条看它自己的过程，只能看。
 */
export function SubagentCard(props: {
  readonly rows: readonly SubagentRow[];
  readonly context: RowContext;
}): ReactNode {
  const text = useText(chatMessages);
  const { rows } = props;
  const tally = tallyOf(rows.map((row) => row.subagent));
  const now = useNow(tally.running > 0);
  const colors = laneColorsOf(rows);
  return (
    <div className={styles.card}>
      <div className={joinClassNames(styles.head, tally.running > 0 && styles.live)}>
        <Icon name={BATCH_ICON} size={ICON_SIZE} />
        {batchTextOf(tally, text)}
      </div>
      <div className={styles.lanes}>
        {rows.map((row, index) => (
          <SubagentLane
            key={row.subagent.id}
            row={row}
            color={colors[index] ?? ''}
            now={now}
            context={props.context}
          />
        ))}
      </div>
    </div>
  );
}
