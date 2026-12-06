import type { EngineItem } from './engine-shapes.ts';

/** 条目流里合好的一行：引擎的条目，加上它在引擎条目流里占的 seq 区间。 */
export interface EngineRow {
  readonly item: EngineItem;
  readonly provider: string;
  readonly turnId: string | undefined;
  /** 最后一次更新的时间（照引擎：合并时取后来那段的时间）。 */
  readonly timestamp: string;
  readonly seqStart: number;
  readonly seqEnd: number;
}

type ToolCall = Extract<EngineItem, { type: 'tool_call' }>;
type AssistantMessage = Extract<EngineItem, { type: 'assistant_message' }>;

function isAssistant(item: EngineItem): item is AssistantMessage {
  return item.type === 'assistant_message';
}

// 后来的一段接在前一段回复上：同一回合、消息 id 对得上（后来的没带 id 也算）
function continuesAssistant(previous: EngineRow, next: EngineRow): boolean {
  if (!isAssistant(previous.item) || !isAssistant(next.item)) {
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

  /** 全部行，按 `seqStart` 排好。 */
  list(): readonly EngineRow[] {
    return this.rows;
  }

  /** `seqEnd` 比 `seq` 大的行：游标之后新增或者变过的。 */
  rowsAfter(seq: number): EngineRow[] {
    return this.rows.filter((row) => row.seqEnd > seq);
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
