import type { MessageAttachment } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { forkSourceOf, isForkingAt, watchForkSource } from './chat-fork.ts';
import { agentOf, conversationOf, TEST_AGENT_ID, TEST_HOST } from './chat-test-data.ts';
import { createFakeConversations } from './chat-test-services.ts';

const HISTORY: MessageAttachment = {
  kind: 'chatHistory',
  title: 'Chat history',
  text: '<chat-history-summary>…</chat-history-summary>',
  itemCount: 12,
  sourceAgentId: TEST_AGENT_ID,
};

test('草稿上带着的那段历史认得出来，没带是空', () => {
  expect(forkSourceOf([HISTORY])).toEqual({ agentId: TEST_AGENT_ID, itemCount: 12 });
  expect(forkSourceOf([])).toBeNull();
});

test('草稿带着历史时订原对话的标题，去掉就放手', () => {
  const source = conversationOf({ agent: agentOf({ title: '给输入框加 @' }) });
  const fake = createFakeConversations(source);
  const titles: (string | null)[] = [];
  const watch = watchForkSource(fake.service, { show: (title) => titles.push(title) });

  watch.follow(TEST_HOST, { agentId: TEST_AGENT_ID, itemCount: 3 });
  expect(titles).toEqual(['给输入框加 @']);
  expect(fake.leases).toEqual([{ isFull: false, isReleased: false }]);

  // 同一个对话不重复订
  watch.follow(TEST_HOST, { agentId: TEST_AGENT_ID, itemCount: 3 });
  expect(fake.leases).toHaveLength(1);

  watch.follow(TEST_HOST, null);
  expect(titles).toEqual(['给输入框加 @', null]);
  expect(fake.leases).toEqual([{ isFull: false, isReleased: true }]);
});

test('原对话还查不到标题时写空，销毁时放手', () => {
  const fake = createFakeConversations(conversationOf({ agent: null }));
  const titles: (string | null)[] = [];
  const watch = watchForkSource(fake.service, { show: (title) => titles.push(title) });
  watch.follow(TEST_HOST, { agentId: TEST_AGENT_ID, itemCount: 1 });
  expect(titles).toEqual([null]);
  watch.stop();
  expect(fake.leases).toEqual([{ isFull: false, isReleased: true }]);
});

test('哪一处在分叉按边界认：到此刻为止（null）跟到某一条各算各的（需求 0124）', () => {
  const second = { epoch: 'e1', seq: 2 };
  const forking = [second, null];
  expect(isForkingAt(forking, { epoch: 'e1', seq: 2 })).toBe(true);
  expect(isForkingAt(forking, null)).toBe(true);
  expect(isForkingAt(forking, { epoch: 'e1', seq: 4 })).toBe(false);
  expect(isForkingAt(forking, { epoch: 'e2', seq: 2 })).toBe(false);
  expect(isForkingAt([second], null)).toBe(false);
  expect(isForkingAt([null], second)).toBe(false);
});
