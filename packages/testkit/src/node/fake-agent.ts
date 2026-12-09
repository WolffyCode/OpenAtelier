import type { Agent } from '@openatelier/sdk';

/** 假 host 上唯一的提供方：新建的对话默认用它，`agents.listProviders` 也只列它。 */
export const FAKE_PROVIDER_ID = 'claude';

/**
 * 造一个对话：只给要关心的字段，其余是合法的默认值——空闲、没有标题、没发过消息、没有提醒和待处理请求，
 * 创建和更新时间是现在。假 host 的 `agents.create` 也用它建对话。
 */
export function fakeAgent(
  fields: Pick<Agent, 'id' | 'workspaceId' | 'cwd'> & Partial<Agent>,
): Agent {
  const now = new Date().toISOString();
  return {
    provider: FAKE_PROVIDER_ID,
    model: null,
    thinkingOptionId: null,
    currentModeId: null,
    availableModes: [],
    status: 'idle',
    title: null,
    createdAt: now,
    updatedAt: now,
    lastUserMessageAt: null,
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
    ...fields,
  };
}
