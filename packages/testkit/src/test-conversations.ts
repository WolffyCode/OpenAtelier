import type { Agent, Conversation, ConversationKey } from '@openatelier/sdk';

// 造对话数据时大家都不关心的那部分。各插件的测试数据在它上面加自己的默认值；协议给对话加字段时只改这一处

/** 造对话时多半不关心的字段：没归档、没有提醒和待处理请求、没在跑、没有用量和后台任务、哪种撤回都不支持。 */
export const QUIET_AGENT_FIELDS = {
  archivedAt: null,
  requiresAttention: false,
  attentionReason: null,
  attentionTimestamp: null,
  pendingPermissions: [],
  lastError: null,
  activeTurn: null,
  usage: null,
  sessionMetrics: [],
  backgroundWork: null,
  rewind: { conversation: false, files: false, both: false },
  cliSession: null,
} satisfies Partial<Agent>;

/**
 * 共享对话数据里的一个对话，什么都还没拿到：后台有（`live`），对话本身、条目、排队、后台任务、子 agent 都还没取到，
 * 草稿是空的。每次给一份新的。
 */
export function emptyConversationOf(key: ConversationKey): Conversation {
  return {
    hostId: key.hostId,
    agentId: key.agentId,
    phase: 'live',
    agent: null,
    window: {
      epoch: null,
      items: [],
      start: null,
      end: null,
      hasOlder: false,
      isLoadingOlder: false,
    },
    queue: null,
    backgroundWork: null,
    subagents: null,
    draft: { text: '', attachments: [], workspaceId: null, choice: null },
    stagedSwitch: null,
    sync: 'idle',
  };
}
