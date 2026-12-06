import type { Agent } from '@openatelier/sdk';

/**
 * 测试里造对话时多半不关心的那些字段：没归档、没有提醒和待处理请求、没在跑、没有用量和后台任务、
 * 哪种撤回都不支持。两份造对话的测试数据都从这里取，协议给对话加字段时只改这一处。
 */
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
} satisfies Partial<Agent>;
