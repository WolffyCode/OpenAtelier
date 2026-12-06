import { describe, expect, test } from 'vitest';
import { conversationState, mostUrgentState } from './conversation-state.ts';
import { agentIn } from './test-agents.ts';

const PERMISSION = {
  id: 'request-1',
  provider: 'claude',
  name: 'Bash',
  kind: 'tool',
} as const;

function stateOf(fields: Parameters<typeof agentIn>[1]): ReturnType<typeof conversationState> {
  return conversationState(agentIn('repo', fields).agent);
}

describe('对话的五档状态', () => {
  test('有待处理请求就是需要输入，在跑、出过错都不管', () => {
    expect(stateOf({ pendingPermissions: [PERMISSION], status: 'running' })).toBe('needsInput');
    expect(
      stateOf({ requiresAttention: true, attentionReason: 'permission', status: 'idle' }),
    ).toBe('needsInput');
  });

  test('出错了还没看是失败；看过以后（提醒清掉）就不算失败了，哪怕状态还停在 error', () => {
    expect(stateOf({ status: 'error', requiresAttention: true, attentionReason: 'error' })).toBe(
      'failed',
    );
    expect(stateOf({ status: 'error', requiresAttention: false, attentionReason: null })).toBe(
      'done',
    );
  });

  test('在跑是运行中；跑完没看是待查看；看过是已完成', () => {
    expect(stateOf({ status: 'running' })).toBe('running');
    expect(stateOf({ status: 'idle', requiresAttention: true, attentionReason: 'finished' })).toBe(
      'unseen',
    );
    expect(stateOf({ status: 'idle' })).toBe('done');
  });

  test('一组里最要紧的：需要输入 > 失败 > 运行中 > 待查看；空的一组是已完成', () => {
    expect(mostUrgentState(['unseen', 'running', 'done'])).toBe('running');
    expect(mostUrgentState(['running', 'failed'])).toBe('failed');
    expect(mostUrgentState(['failed', 'needsInput', 'unseen'])).toBe('needsInput');
    expect(mostUrgentState([])).toBe('done');
  });
});
