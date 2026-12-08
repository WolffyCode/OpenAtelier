import { agentIdSchema, hostIdSchema } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { emptyConversationOf } from './test-conversations.ts';

const KEY = {
  hostId: hostIdSchema.parse('host-1'),
  agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
};

test('空的对话：就是给的那一个，后台有、什么都还没拿到、草稿是空的；每次一份新的，改一份不影响另一份', () => {
  const first = emptyConversationOf(KEY);
  expect(first).toMatchObject({ ...KEY, phase: 'live', agent: null, queue: null, sync: 'idle' });
  expect(first.window.items).toEqual([]);
  expect(first.draft).toEqual({ text: '', attachments: [], workspaceId: null, choice: null });
  const second = emptyConversationOf(KEY);
  expect(second).toEqual(first);
  expect(second.window).not.toBe(first.window);
  expect(second.draft).not.toBe(first.draft);
});
