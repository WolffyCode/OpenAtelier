import type { ChatItem } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { replyItem, toolItem, userItem } from './chat-test-data.ts';
import { turnChangesOf } from './turn-changes.ts';

function writeItem(filePath: string, status: 'completed' | 'failed'): ChatItem {
  return {
    ...replyItem(9),
    id: `write:${filePath}`,
    kind: 'tool.write',
    data: {
      callId: filePath,
      name: 'Write',
      status,
      error: null,
      detail: { type: 'write', filePath, content: '一' },
    },
  };
}

test('同一个文件改几次合在一起，按第一次改的先后；没改成的、别的工具不算', () => {
  const turn = [
    userItem(1),
    toolItem(2, 'edit'),
    toolItem(3, 'shell'),
    writeItem('/repo/new.ts', 'completed'),
    writeItem('/repo/bad.ts', 'failed'),
    toolItem(4, 'edit'),
    toolItem(5, 'edit', 'failed'),
    replyItem(6),
  ];
  const changes = turnChangesOf(turn);
  expect(changes.map((change) => change.filePath)).toEqual(['/repo/a.ts', '/repo/new.ts']);
  expect(changes.map((change) => change.edits.length)).toEqual([2, 1]);
  expect(turnChangesOf([userItem(1), replyItem(2)])).toEqual([]);
});
