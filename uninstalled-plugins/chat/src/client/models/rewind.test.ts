import type { ChatItem } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { agentOf, localItem, replyItem, userItem } from './chat-test-data.ts';
import { restoredTextOf, rewindOptionsOf } from './rewind.ts';

const ALL = { conversation: true, files: true, both: true };
const NONE = { conversation: false, files: false, both: false };
const SWITCH: ChatItem = {
  ...replyItem(3),
  id: 'switch',
  kind: 'providerSwitch',
  data: {
    fromProvider: 'claude',
    toProvider: 'codex',
    fromModel: null,
    toModel: null,
    context: { includedItems: 1, truncated: false, charCount: 1, budgetChars: 2 },
  },
};

test('自己发的、送到的、有字的能撤；还在路上的、空的不能', () => {
  const items = [userItem(1), replyItem(2), userItem(3, '  '), userItem(4), localItem('路上')];
  const options = rewindOptionsOf(agentOf({ rewind: ALL }), items);
  expect(options.modes).toEqual(['conversation', 'files', 'both']);
  expect([...options.messageIds]).toEqual(['m-1', 'm-4']);
  expect(options.latestMessageId).toBe('m-4');
});

test('换过 CLI 的，只有换了以后发的能撤', () => {
  const items = [userItem(1), replyItem(2), SWITCH, userItem(4)];
  const options = rewindOptionsOf(agentOf({ rewind: { ...NONE, conversation: true } }), items);
  expect(options.modes).toEqual(['conversation']);
  expect([...options.messageIds]).toEqual(['m-4']);
});

test('一种都不支持、对话还没建出来，什么都不能撤', () => {
  expect(rewindOptionsOf(agentOf({ rewind: NONE }), [userItem(1)]).messageIds.size).toBe(0);
  expect(rewindOptionsOf(null, [userItem(1)]).modes).toEqual([]);
});

test('撤了对话、输入框又空着，才把字放回去', () => {
  expect(restoredTextOf('conversation', '原话', ' ')).toBe('原话');
  expect(restoredTextOf('both', '原话', '')).toBe('原话');
  expect(restoredTextOf('both', '原话', '正在写')).toBeNull();
  expect(restoredTextOf('files', '原话', '')).toBeNull();
});
