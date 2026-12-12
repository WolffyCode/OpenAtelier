import type {
  AgentMetric,
  ChatItem,
  ConversationItem,
  Cursor,
  LocalUserMessage,
  ToolDetail,
} from '@openatelier/sdk';
import { activityOf, type ChatActivity } from './chat-activity.ts';
import { isSubagentCall, type SubagentCall } from './subagents.ts';
import { turnChangesOf, type FileChange } from './turn-changes.ts';

/** 工具调用合成一行时按哪几类计数；排的顺序就是摘要里的顺序。 */
export const TOOL_SUMMARY_KINDS = ['read', 'search', 'edit', 'shell', 'other'] as const;

/** 摘要里的一类。 */
export type ToolSummaryKind = (typeof TOOL_SUMMARY_KINDS)[number];

/** 一组连续的工具调用里每一类有几次；没有的类不在里面。 */
export type ToolSummary = Readonly<Partial<Record<ToolSummaryKind, number>>>;

/** 时间线上的一行。 */
export type TimelineRow =
  | {
      readonly kind: 'item';
      readonly key: string;
      readonly item: ConversationItem;
      /** 这一条还在长：对话在跑、它又是最后一条。 */
      readonly isStreaming: boolean;
      /** 是不是一组工具调用展开后里面的一步。 */
      readonly isNested: boolean;
    }
  | {
      readonly kind: 'tools';
      readonly key: string;
      readonly summary: ToolSummary;
      /** 有几步没成功：工具报错的，命令退出码不是 0 的。 */
      readonly failedCount: number;
      /** 有没有还在跑的一步。 */
      readonly isRunning: boolean;
      readonly isExpanded: boolean;
    }
  | {
      readonly kind: 'subagents';
      readonly key: string;
      /** 起它们的那几条工具调用：同一批连着派出去的合成一张卡；列表还没订到时照旧一条画一行。 */
      readonly calls: readonly SubagentCall[];
    }
  | {
      readonly kind: 'changes';
      readonly key: string;
      /** 说完的这一轮改过的文件。 */
      readonly changes: readonly FileChange[];
    }
  | {
      readonly kind: 'footer';
      readonly key: string;
      /** 这一轮还在跑时此刻在做什么；说完了为 `null`。 */
      readonly activity: ChatActivity | null;
      /** 这一轮从第一条到最后一条的时间（毫秒时间戳）。 */
      readonly startedAt: number;
      readonly endedAt: number;
      /** 「拷贝这一轮」拷贝的文字：这一轮的回复，按先后接起来。 */
      readonly copyText: string;
      /** 引擎给的这一轮的统计；没有是空数组。 */
      readonly metrics: readonly AgentMetric[];
      /** 分叉到这一轮为止用的位置；最后一条还没有位置（自己刚发的）时为 `null`，那就是分到此刻。 */
      readonly boundary: Cursor | null;
    };

/** 时间线怎么排：对话在不在跑、是不是在等你处理、展开了哪些组。 */
export interface TimelineInput {
  readonly items: readonly ConversationItem[];
  readonly isRunning: boolean;
  readonly isWaitingForUser?: boolean;
  /** 引擎说正在跑的这一轮从什么时候开始（毫秒时间戳）；没说就从这一轮的第一条算。 */
  readonly runningSince?: number | null;
  readonly expandedKeys: readonly string[];
}

const TOOL_PREFIX = 'tool.';
/** 计划、提问、子 agent 是工具调用，但各自是一张卡，不合进摘要。 */
const STANDALONE_TOOLS: ReadonlySet<string> = new Set([
  'tool.plan',
  'tool.question',
  'tool.subAgent',
]);
const GROUP_KEY_PREFIX = 'tools:';
const FOOTER_KEY_PREFIX = 'footer:';
const CHANGES_KEY_PREFIX = 'changes:';
const TURN_SEPARATOR = '\n\n';
/** 一组工具调用还在跑、没点开时，露出最近这么多步。 */
const LIVE_STEPS = 3;

const SUMMARY_KIND_BY_DETAIL: Readonly<Partial<Record<ToolDetail['type'], ToolSummaryKind>>> = {
  read: 'read',
  search: 'search',
  fetch: 'search',
  edit: 'edit',
  write: 'edit',
  shell: 'shell',
};

// 只认细节带 type 的工具调用（读、改、跑……）；提问这类细节不一样的另成一条
type ToolItem = Extract<ChatItem, { data: { detail: ToolDetail } }>;

function isUserMessage(item: ConversationItem): boolean {
  return item.kind === 'message.user';
}

function isGroupedTool(item: ConversationItem): item is ToolItem {
  const isTool = item.kind.startsWith(TOOL_PREFIX) && !STANDALONE_TOOLS.has(item.kind);
  return isTool && 'detail' in item.data && 'type' in item.data.detail;
}

function summaryOf(tools: readonly ToolItem[]): ToolSummary {
  const counts: Partial<Record<ToolSummaryKind, number>> = {};
  for (const tool of tools) {
    const kind = SUMMARY_KIND_BY_DETAIL[tool.data.detail.type] ?? 'other';
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}

function hasFailed(tool: ToolItem): boolean {
  const { status, detail } = tool.data;
  const isBadExit = detail.type === 'shell' && (detail.exitCode ?? 0) !== 0;
  return status === 'failed' || (status === 'completed' && isBadExit);
}

/** 一组工具调用的展开键：按组里第一步的 id，组长了也不变。 */
export function toolGroupKey(firstToolId: string): string {
  return `${GROUP_KEY_PREFIX}${firstToolId}`;
}

/** 一轮：从一条自己的消息到下一条之前；对话开头没有自己的消息时，开头那些也算一轮。 */
function splitTurns(items: readonly ConversationItem[]): ConversationItem[][] {
  const turns: ConversationItem[][] = [];
  for (const item of items) {
    const current = turns.at(-1);
    if (current === undefined || isUserMessage(item)) {
      turns.push([item]);
    } else {
      current.push(item);
    }
  }
  return turns;
}

function timeOf(item: ConversationItem): number {
  return Date.parse(item.at);
}

// 分叉的边界是条目的位置：它的 epoch 和 seqEnd（0059）
function boundaryOf(item: ConversationItem): Cursor | null {
  const { position } = item;
  return position === null ? null : { epoch: position.epoch, seq: position.seqEnd };
}

function metricsOf(turn: readonly ConversationItem[]): readonly AgentMetric[] {
  const tail = turn.findLast((item) => 'turnMetrics' in item && item.turnMetrics !== undefined);
  return tail !== undefined && 'turnMetrics' in tail ? (tail.turnMetrics ?? []) : [];
}

function footerOf(
  turn: readonly ConversationItem[],
  activity: ChatActivity | null,
  runningSince: number | null,
): TimelineRow | null {
  const [first] = turn;
  const last = turn.at(-1);
  const hasReply = turn.some((item) => !isUserMessage(item));
  if (first === undefined || last === undefined || (!hasReply && activity === null)) {
    return null;
  }
  const replies = turn.flatMap((item) =>
    item.kind === 'message.assistant' ? [item.data.text] : [],
  );
  return {
    kind: 'footer',
    key: `${FOOTER_KEY_PREFIX}${first.id}`,
    activity,
    startedAt: (activity === null ? null : runningSince) ?? timeOf(first),
    endedAt: timeOf(last),
    copyText: replies.join(TURN_SEPARATOR),
    metrics: metricsOf(turn),
    boundary: boundaryOf(last),
  };
}

// 说完的一轮改过文件的，末尾列出来；还在跑时不出，免得一边改一边跳
function changesRow(
  turn: readonly ConversationItem[],
  activity: ChatActivity | null,
): readonly TimelineRow[] {
  const [first] = turn;
  const changes = activity === null ? turnChangesOf(turn) : [];
  if (first === undefined || changes.length === 0) {
    return [];
  }
  return [{ kind: 'changes', key: `${CHANGES_KEY_PREFIX}${first.id}`, changes }];
}

// 从 start 起连着的、都是这一种的几条
function runFrom<T extends ConversationItem>(
  turn: readonly ConversationItem[],
  start: number,
  matches: (item: ConversationItem) => item is T,
): T[] {
  const run: T[] = [];
  for (
    let next = turn[start];
    next !== undefined && matches(next);
    next = turn[start + run.length]
  ) {
    run.push(next);
  }
  return run;
}

// 一轮里的条目：连续的工具调用合成一组，展开的组后面跟着组里的每一步；连着起的子 agent 合成一张卡，别的交给渲染器
function turnRows(
  turn: readonly ConversationItem[],
  streamingId: string | null,
  expanded: ReadonlySet<string>,
): TimelineRow[] {
  const rows: TimelineRow[] = [];
  let index = 0;
  for (let item = turn[index]; item !== undefined; item = turn[index]) {
    if (isSubagentCall(item)) {
      const calls = runFrom(turn, index, isSubagentCall);
      rows.push({ kind: 'subagents', key: item.id, calls });
      index += calls.length;
    } else if (isGroupedTool(item)) {
      const tools = runFrom(turn, index, isGroupedTool);
      rows.push(...toolGroupRows(tools, streamingId, expanded));
      index += tools.length;
    } else {
      const isStreaming = item.id === streamingId;
      rows.push({ kind: 'item', key: item.id, item, isStreaming, isNested: false });
      index += 1;
    }
  }
  return rows;
}

// 一组连续的工具调用：一行摘要，展开或者在跑时后面跟着每一步
function toolGroupRows(
  tools: readonly ToolItem[],
  streamingId: string | null,
  expanded: ReadonlySet<string>,
): TimelineRow[] {
  const [first] = tools;
  if (first === undefined) {
    return [];
  }
  const key = toolGroupKey(first.id);
  const isExpanded = expanded.has(key);
  const isRunning = tools.some((tool) => tool.data.status === 'running');
  const summary = {
    kind: 'tools' as const,
    key,
    summary: summaryOf(tools),
    failedCount: tools.filter(hasFailed).length,
    isRunning,
    isExpanded,
  };
  if (!isExpanded && !isRunning) {
    return [summary];
  }
  const shown = isRunning && !isExpanded ? tools.slice(-LIVE_STEPS) : tools;
  return [
    summary,
    ...shown.map((tool) => ({
      kind: 'item' as const,
      key: tool.id,
      item: tool,
      isStreaming: tool.id === streamingId,
      isNested: true,
    })),
  ];
}

/**
 * 时间线的行：按一轮一轮排，一轮里连续的工具调用合成一组（计划、提问不合），在跑的那组露出最近几步；说完的一轮改过文件的
 * 列出改了哪些，底下一行拷贝和用时；对话在跑时最后一轮底下是此刻在做什么和停止，最后一条是「还在长」的那条。
 */
export function timelineRowsOf(input: TimelineInput): TimelineRow[] {
  const expanded = new Set(input.expandedKeys);
  const last = input.items.at(-1);
  const streamingId = input.isRunning && last !== undefined ? last.id : null;
  const turns = splitTurns(input.items);
  return turns.flatMap((turn, index) => {
    const isRunningTurn = input.isRunning && index === turns.length - 1;
    const activity = isRunningTurn ? activityOf(last, input.isWaitingForUser ?? false) : null;
    const footer = footerOf(turn, activity, input.runningSince ?? null);
    const rows = [...turnRows(turn, streamingId, expanded), ...changesRow(turn, activity)];
    return footer === null ? rows : [...rows, footer];
  });
}

/** 自己刚发、还没等到回声的那条消息（它没有位置）。 */
export function isLocalMessage(item: ConversationItem): item is LocalUserMessage {
  return item.position === null;
}
