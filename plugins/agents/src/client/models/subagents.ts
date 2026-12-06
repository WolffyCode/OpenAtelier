import type { ConversationItem, Subagent } from '@openatelier/sdk';

/** 画成一行的一个子 agent：它本身，加上它在第几层（它自己起的子 agent 缩进一层）。 */
export interface SubagentRow {
  readonly subagent: Subagent;
  readonly depth: number;
}

/** 起子 agent 的那条工具调用的 `callId`；不是这种调用时为 `null`。 */
export function subagentCallIdOf(item: ConversationItem): string | null {
  const isSubagentCall = item.kind === 'tool.subAgent';
  return isSubagentCall ? item.data.callId : null;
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

/**
 * 这条工具调用起的子 agent，按辈分排好：顶层按起的先后，它自己起的紧跟在它后面、缩进一层。
 * 列表还没订到、这条调用没起出子 agent 时是空数组。
 */
export function subagentRowsOf(
  callId: string,
  subagents: readonly Subagent[] | null,
): readonly SubagentRow[] {
  if (subagents === null) {
    return [];
  }
  const byId = new Map(subagents.map((each) => [each.id, each]));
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
