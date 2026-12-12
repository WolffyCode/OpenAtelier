import { systemErrorOf } from './system-error.ts';
import type { EngineItem, EngineMetric } from './engine-shapes.ts';

/** 条目流里合好的一行：引擎的条目，加上它在引擎条目流里占的 seq 区间。 */
export interface EngineRow {
  readonly item: EngineItem;
  readonly provider: string;
  readonly turnId: string | undefined;
  /** 最后一次更新的时间（照引擎：合并时取后来那段的时间）。 */
  readonly timestamp: string;
  readonly seqStart: number;
  readonly seqEnd: number;
  /** 这一轮的统计：只在挂回合尾巴的那一行上有。 */
  readonly turnMetrics?: readonly EngineMetric[] | undefined;
  /**
   * 回合跑完、统计挂上来时条目流走到的 seq。挂统计不占 seq，所以带游标来补的订阅方要靠它知道这一行在游标之后变过。
   */
  readonly stampedAtSeq?: number | undefined;
}

type ToolCall = Extract<EngineItem, { type: 'tool_call' }>;
type AssistantMessage = Extract<EngineItem, { type: 'assistant_message' }>;

function isAssistant(item: EngineItem): item is AssistantMessage {
  return item.type === 'assistant_message';
}

// 后来的一段接在前一段回复上：同一回合、消息 id 对得上（后来的没带 id 也算）。引擎记的系统报错不跟前后的回复拼：
// 引擎的规则里两边都没有回合号也算同一回合，会拼成「前一段回复[System Error] …」或者两条报错拼成一条，这里不照它
function continuesAssistant(previous: EngineRow, next: EngineRow): boolean {
  if (!isAssistant(previous.item) || !isAssistant(next.item)) {
    return false;
  }
  const isSystemErrorInvolved =
    systemErrorOf(previous) !== undefined || systemErrorOf(next) !== undefined;
  if (isSystemErrorInvolved) {
    return false;
  }
  const isSameMessage =
    next.item.messageId === undefined || next.item.messageId === previous.item.messageId;
  return previous.turnId === next.turnId && isSameMessage;
}

function isUnknownDetail(detail: unknown): boolean {
  return (
    typeof detail === 'object' && detail !== null && 'type' in detail && detail.type === 'unknown'
  );
}

// 引擎投出来的「替 agent 送进来的提示」：定时、别的 agent 的消息和通知。它们跟用户消息一样开一个新回合
const DELIVERED_PROMPT_TOOLS: ReadonlySet<string> = new Set([
  'heartbeat',
  'agent_message',
  'agent_finished',
  'agent_errored',
  'agent_needs_permission',
  'agent_closed',
]);

function startsTurn(item: EngineItem): boolean {
  const isDeliveredPrompt = item.type === 'tool_call' && DELIVERED_PROMPT_TOOLS.has(item.name);
  return item.type === 'user_message' || item.type === 'provider_switch' || isDeliveredPrompt;
}

// 后一行是不是还在前一行那一轮里：两边都有回合 id 就看 id；缺了 id 时，后一行是开新回合的那几种就不是
function continuesTurn(previous: EngineRow, next: EngineRow): boolean {
  if (previous.turnId !== undefined && next.turnId !== undefined) {
    return previous.turnId === next.turnId;
  }
  return !startsTurn(next.item);
}

// 认出来的细节不被后来认不出的盖掉
function mergeToolDetail(existing: unknown, incoming: unknown): unknown {
  if (isUnknownDetail(incoming) && !isUnknownDetail(existing)) {
    return existing;
  }
  return incoming;
}

// 照引擎：两边的 metadata 浅合并，后来的盖掉同名的键（codex 提问的答案在后来那次里）
function mergeToolMetadata(existing: ToolCall, incoming: ToolCall) {
  if (existing.metadata === undefined && incoming.metadata === undefined) {
    return {};
  }
  return { metadata: { ...existing.metadata, ...incoming.metadata } };
}

function mergeToolCall(existing: ToolCall, incoming: ToolCall): ToolCall {
  const merged = {
    ...existing,
    ...incoming,
    detail: mergeToolDetail(existing.detail, incoming.detail),
    ...mergeToolMetadata(existing, incoming),
  };
  if (incoming.status === 'completed' || incoming.status === 'canceled') {
    return { ...merged, error: null };
  }
  return merged;
}

/**
 * 引擎的条目流投影：一行行追加引擎的原始条目，按引擎的规则合成跟拉回来的历史一样的行。规则照内部引擎 0.19.1 的
 * `packages/server/src/server/agent/timeline-projection.ts`（`TimelineProjection.appendProjected`）：
 * - 同一次工具调用（同一个 callId、同一回合）的后续更新合进第一次出现的那一行；
 * - 流式回复的下一段接在它前面那段上（seq 连续、同一回合、消息 id 对得上）；带消息 id 的那段可以越过中途插进来的
 *   用户消息（插话）接回去；
 * - 思考的下一段接在紧挨着的上一段思考上（seq 连续、同一回合）；
 * - 其余的各成一行。
 * 合并时 `seqStart` 不变、`seqEnd` 变大，所以按 `seq:<seqStart>` 起的条目 id 跟拉回来的历史一致。
 * 回合统计照同一个文件的 `stampTurnMetrics`：挂在这一轮最后一条回复上，没有回复时挂在最后一条工具调用上。
 * 撤回对话时引擎记一条退役，被撤掉的行从这里拿掉（`retire`）。
 */
export class TimelineProjection {
  private readonly rows: EngineRow[] = [];
  private readonly toolRowIndex = new Map<string, number>();

  /** 追加一行（引擎的原始条目，或者已经合好的历史条目），返回追加后受影响的那一行。 */
  append(row: EngineRow): EngineRow {
    const index = this.toolIdentityIndex(row) ?? this.continuationIndex(row);
    if (index !== undefined) {
      return this.mergeInto(index, row);
    }
    if (row.item.type === 'tool_call') {
      this.toolRowIndex.set(row.item.callId, this.rows.length);
    }
    this.rows.push(row);
    return row;
  }

  /** 清空：条目流要整段重来时用。 */
  clear(): void {
    this.rows.length = 0;
    this.toolRowIndex.clear();
  }

  /**
   * 撤回了对话：位置（`seqStart`）在 `fromSeq` 或之后的行离开对话。照引擎的「退役」按行开始的位置算，
   * 所以从 `fromSeq` 之前开始、后来才合完的那一行留着。
   */
  retire(fromSeq: number): void {
    const kept = this.rows.filter((row) => row.seqStart < fromSeq);
    this.rows.length = 0;
    this.toolRowIndex.clear();
    for (const row of kept) {
      if (row.item.type === 'tool_call') {
        this.toolRowIndex.set(row.item.callId, this.rows.length);
      }
      this.rows.push(row);
    }
  }

  /** 全部行，按 `seqStart` 排好。 */
  list(): readonly EngineRow[] {
    return this.rows;
  }

  /** 游标之后新增或者变过的行：`seqEnd` 比 `seq` 大的，和条目流走到 `seq` 或更后面时才挂上统计的。 */
  rowsAfter(seq: number): EngineRow[] {
    return this.rows.filter((row) => row.seqEnd > seq || (row.stampedAtSeq ?? -1) >= seq);
  }

  /**
   * 把一轮跑完的统计挂到它的尾巴那一行上，返回挂好的那一行；这一轮没有能挂的行时返回 `undefined`。
   * `atSeq` 是条目流这时走到的 seq。
   */
  stampTurnMetrics(
    metrics: readonly EngineMetric[],
    turn: { readonly turnId: string | undefined; readonly atSeq: number },
  ): EngineRow | undefined {
    const index = this.turnFooterIndex(turn.turnId);
    const row = index === undefined ? undefined : this.rows[index];
    if (index === undefined || row === undefined) {
      return undefined;
    }
    const stamped = { ...row, turnMetrics: metrics, stampedAtSeq: turn.atSeq };
    this.rows[index] = stamped;
    return stamped;
  }

  // 回合的尾巴：这一轮里最后一条回复；没有回复、这一轮最后一行是工具调用，就是它
  private turnFooterIndex(turnId: string | undefined): number | undefined {
    const last = this.lastIndexOfTurn(turnId);
    if (last === undefined) {
      return undefined;
    }
    const first = this.firstIndexOfTurnEndingAt(last);
    const replyIndex = this.rows.findLastIndex(
      (row, index) => index >= first && index <= last && row.item.type === 'assistant_message',
    );
    if (replyIndex >= 0) {
      return replyIndex;
    }
    return this.rows[last]?.item.type === 'tool_call' ? last : undefined;
  }

  // 这一轮从哪一行开始：从它的最后一行往回走，走到跟后一行不在同一轮的那一行为止
  private firstIndexOfTurnEndingAt(last: number): number {
    let first = last;
    while (first > 0) {
      const previous = this.rows[first - 1];
      const row = this.rows[first];
      const isSameTurn =
        previous !== undefined && row !== undefined && continuesTurn(previous, row);
      if (!isSameTurn) {
        break;
      }
      first -= 1;
    }
    return first;
  }

  // 这一轮的最后一行。从 CLI 的记录重放出来的行没有回合 id，那就是末尾那一轮；末尾是别的回合的，说明这一轮没写过行
  private lastIndexOfTurn(turnId: string | undefined): number | undefined {
    const tail = this.rows.length - 1;
    if (tail < 0) {
      return undefined;
    }
    if (turnId === undefined) {
      return tail;
    }
    const index = this.rows.findLastIndex((row) => row.turnId === turnId);
    if (index >= 0) {
      return index;
    }
    return this.rows[tail]?.turnId === undefined ? tail : undefined;
  }

  private toolIdentityIndex(row: EngineRow): number | undefined {
    if (row.item.type !== 'tool_call') {
      return undefined;
    }
    const index = this.toolRowIndex.get(row.item.callId);
    const existing = index === undefined ? undefined : this.rows[index];
    const isSameTurnCall = existing?.item.type === 'tool_call' && existing.turnId === row.turnId;
    return isSameTurnCall ? index : undefined;
  }

  // 接在哪一行上：紧挨着的上一行思考；或者回复，越过末尾那几条用户消息去找（越过时要带消息 id）
  private continuationIndex(row: EngineRow): number | undefined {
    const last = this.rows.at(-1);
    if (last === undefined) {
      return undefined;
    }
    if (row.item.type === 'reasoning') {
      const isAdjacentReasoning =
        last.item.type === 'reasoning' &&
        last.seqEnd + 1 === row.seqStart &&
        last.turnId === row.turnId;
      return isAdjacentReasoning ? this.rows.length - 1 : undefined;
    }
    return this.assistantContinuationIndex(row);
  }

  private assistantContinuationIndex(row: EngineRow): number | undefined {
    if (!isAssistant(row.item)) {
      return undefined;
    }
    const { index, coveredThrough } = this.lastRowBeforeUserMessages();
    const previous = this.rows[index];
    if (previous === undefined || !continuesAssistant(previous, row)) {
      return undefined;
    }
    const isSkippingUserRows = index < this.rows.length - 1;
    if (isSkippingUserRows && row.item.messageId === undefined) {
      return undefined;
    }
    return coveredThrough + 1 === row.seqStart ? index : undefined;
  }

  // 末尾那几条用户消息之前的最后一行，和从它到末尾已经覆盖到的最大 seq
  private lastRowBeforeUserMessages(): { index: number; coveredThrough: number } {
    let index = this.rows.length - 1;
    let coveredThrough = this.rows[index]?.seqEnd ?? -1;
    while (index >= 0 && this.rows[index]?.item.type === 'user_message') {
      index -= 1;
      coveredThrough = Math.max(coveredThrough, this.rows[index]?.seqEnd ?? coveredThrough);
    }
    return { index, coveredThrough };
  }

  private mergeInto(index: number, row: EngineRow): EngineRow {
    const existing = this.rows[index];
    if (existing === undefined) {
      throw new Error(`投影里没有第 ${index} 行`);
    }
    const merged: EngineRow = {
      ...existing,
      item: mergeItems(existing.item, row.item),
      timestamp: row.timestamp,
      seqEnd: Math.max(existing.seqEnd, row.seqEnd),
      turnMetrics: row.turnMetrics ?? existing.turnMetrics,
    };
    this.rows[index] = merged;
    return merged;
  }
}

function mergeItems(existing: EngineItem, incoming: EngineItem): EngineItem {
  if (existing.type === 'tool_call' && incoming.type === 'tool_call') {
    return mergeToolCall(existing, incoming);
  }
  if (existing.type === 'assistant_message' && incoming.type === 'assistant_message') {
    const text = `${existing.text}${incoming.text}`;
    return existing.messageId === undefined ? { type: existing.type, text } : { ...existing, text };
  }
  if (existing.type === 'reasoning' && incoming.type === 'reasoning') {
    return { type: 'reasoning', text: `${existing.text}${incoming.text}` };
  }
  throw new Error(`${existing.type} 和 ${incoming.type} 合不到一起`);
}
