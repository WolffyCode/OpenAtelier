import type { ConversationItem, Subagent } from '@openatelier/sdk';

/** 起子 agent 的那条工具调用。 */
export type SubagentCall = Extract<ConversationItem, { kind: 'tool.subAgent' }>;

/** 画成一行的一个子 agent：它本身，加上它在第几层（它自己起的子 agent 缩进一层）。 */
export interface SubagentRow {
  readonly subagent: Subagent;
  readonly depth: number;
}

/** 是不是起子 agent 的那条工具调用。 */
export function isSubagentCall(item: ConversationItem): item is SubagentCall {
  return item.kind === 'tool.subAgent';
}

/** 一个子 agent 怎么称呼：名字和后面那行灰字。 */
export interface SubagentName {
  /** 名字；引擎什么都没给时为 `null`。 */
  readonly label: string | null;
  readonly note: string | null;
}

/**
 * 照内部引擎的客户端：同一批派出去的几个靠任务分得开，所以有任务（`description`）就拿它当名字；灰字用 CLI 给的补充说明
 * （类型、模型、用量），还没给时，名字用的是任务就补上类型（`title`）。
 */
export function subagentNameOf(subagent: Subagent): SubagentName {
  const { title, description } = subagent;
  const fallbackNote = description === null ? null : title;
  return { label: description ?? title, note: subagent.subtitle ?? fallbackNote };
}

/** 输入框上沿列出来的子 agent：这个对话的全部，收走了的除外；列表还没订到时没有。 */
export function visibleSubagentsOf(
  subagents: readonly Subagent[] | null,
  dismissedIds: readonly string[],
): readonly Subagent[] {
  const dismissed = new Set(dismissedIds);
  return (subagents ?? []).filter((each) => !dismissed.has(each.id));
}

/** 一批子 agent 各是什么情况：在干的、干完的、停下的（失败、被取消）。 */
export interface SubagentTally {
  readonly total: number;
  readonly running: number;
  readonly done: number;
  readonly stopped: number;
}

/** 数一数一批子 agent 各是什么情况，见 {@link SubagentTally}。 */
export function tallyOf(subagents: readonly Subagent[]): SubagentTally {
  const count = (status: Subagent['status']) =>
    subagents.filter((each) => each.status === status).length;
  return {
    total: subagents.length,
    running: count('running'),
    done: count('completed'),
    stopped: count('failed') + count('canceled'),
  };
}

// 顺着上一层往上找，取最上面那一层的工具调用；链断了（引擎只给了这一层）、成环了就用走到的最后一个
function rootCallIdOf(subagent: Subagent, byId: ReadonlyMap<string, Subagent>): string | null {
  const seen = new Set<string>();
  let current: Subagent | undefined = subagent;
  let callId = subagent.toolCallId;
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    callId = current.toolCallId ?? callId;
    current = current.parentSubagentId === null ? undefined : byId.get(current.parentSubagentId);
  }
  return callId;
}

// 上面有几层，只数列表里真有的那几层
function depthOf(subagent: Subagent, byId: ReadonlyMap<string, Subagent>): number {
  const seen = new Set<string>();
  const above = (each: Subagent) =>
    each.parentSubagentId === null ? undefined : byId.get(each.parentSubagentId);
  let depth = 0;
  for (let parent = above(subagent); parent !== undefined && !seen.has(parent.id);) {
    seen.add(parent.id);
    depth += 1;
    parent = above(parent);
  }
  return depth;
}

// 一条工具调用起的子 agent，按辈分排好
function rowsOfCall(
  callId: string,
  subagents: readonly Subagent[],
  byId: ReadonlyMap<string, Subagent>,
): readonly SubagentRow[] {
  const mine = subagents.filter((each) => rootCallIdOf(each, byId) === callId);
  const childrenOf = (parentId: string | null) =>
    mine
      .filter((each) => each.parentSubagentId === parentId)
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
  const rows: SubagentRow[] = [];
  const walk = (parentId: string | null) => {
    for (const subagent of childrenOf(parentId)) {
      rows.push({ subagent, depth: depthOf(subagent, byId) });
      walk(subagent.id);
    }
  };
  walk(null);
  // 上一层已经不在列表里的（引擎只给了这一层）也要露出来，不然看不见
  const shown = new Set(rows.map((row) => row.subagent.id));
  const orphans = mine.filter((each) => !shown.has(each.id));
  return [...rows, ...orphans.map((subagent) => ({ subagent, depth: 0 }))];
}

/**
 * 这几条工具调用（同一批派出去的）起的子 agent：按调用的先后，每条里顶层按起的先后，它自己起的紧跟在它后面、缩进一层。
 * 列表还没订到、这几条调用没起出子 agent 时是空数组。
 */
export function subagentRowsOf(
  callIds: readonly string[],
  subagents: readonly Subagent[] | null,
): readonly SubagentRow[] {
  if (subagents === null) {
    return [];
  }
  const byId = new Map(subagents.map((each) => [each.id, each]));
  return callIds.flatMap((callId) => rowsOfCall(callId, subagents, byId));
}
