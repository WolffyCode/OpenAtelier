import type { Subagent, SubagentEvent } from '@openatelier/protocol';

/** 子 agent 列表收到一条增量：按 `id` 原地替换，没有就加在最后；离开的去掉。 */
export function applySubagentEvent(
  subagents: readonly Subagent[],
  event: SubagentEvent,
): readonly Subagent[] {
  if (event.kind === 'remove') {
    return subagents.filter((subagent) => subagent.id !== event.subagentId);
  }
  const isKnown = subagents.some((subagent) => subagent.id === event.subagent.id);
  if (!isKnown) {
    return [...subagents, event.subagent];
  }
  return subagents.map((subagent) =>
    subagent.id === event.subagent.id ? event.subagent : subagent,
  );
}
