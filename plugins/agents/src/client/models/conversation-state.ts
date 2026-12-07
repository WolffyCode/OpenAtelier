import type { Agent } from '@openatelier/sdk';

/**
 * 对话在列表上的五档状态，从最要紧往下排：需要输入（有待处理请求）、失败（出错了还没看）、运行中、
 * 待查看（跑完了还没看）、已完成。对话树的行、收起的项目和分区、对话卡的页签都用它。
 */
const CONVERSATION_STATES = ['needsInput', 'failed', 'running', 'unseen', 'done'] as const;

/** 对话的五档状态，见 {@link CONVERSATION_STATES}。 */
export type ConversationState = (typeof CONVERSATION_STATES)[number];

/** 算状态要用到的对话字段。 */
export type ConversationStateInput = Pick<
  Agent,
  'status' | 'requiresAttention' | 'attentionReason' | 'pendingPermissions'
>;

/**
 * 照内部引擎的客户端算五档：有待处理请求就是需要输入，不管在不在跑；出错算一种提醒，看过以后就不算失败了，
 * 哪怕状态要到下一回合开始才离开 `error`；在跑算运行中；跑完而没看过是待查看。
 */
export function conversationState(agent: ConversationStateInput): ConversationState {
  const isWaitingForUser =
    agent.pendingPermissions.length > 0 || agent.attentionReason === 'permission';
  if (isWaitingForUser) {
    return 'needsInput';
  }
  const hasUnreadError = agent.requiresAttention && agent.attentionReason === 'error';
  if (hasUnreadError) {
    return 'failed';
  }
  if (agent.status === 'running') {
    return 'running';
  }
  if (agent.requiresAttention) {
    return 'unseen';
  }
  return 'done';
}

/** 一组对话里最要紧的那一档：收起的项目、分区标题上显示它；一个都没有时是已完成。 */
export function mostUrgentState(states: Iterable<ConversationState>): ConversationState {
  let mostUrgentIndex = CONVERSATION_STATES.indexOf('done');
  for (const state of states) {
    mostUrgentIndex = Math.min(mostUrgentIndex, CONVERSATION_STATES.indexOf(state));
  }
  return CONVERSATION_STATES[mostUrgentIndex] ?? 'done';
}

/** 跑完了没看、出错了没看：能「标为已读」的就是这两档。 */
export function isUnread(state: ConversationState): boolean {
  return state === 'unseen' || state === 'failed';
}
