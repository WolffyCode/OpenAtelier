import type { ChatItem } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import type { ConversationWindow } from '@openatelier/sdk';
import { assistantItem, cursorOf, pageOf, userItem } from './testing.ts';
import {
  addLocalMessage,
  applyItem,
  applyRetirement,
  EMPTY_WINDOW,
  markLocalMessageSent,
  mergePage,
  prependOlderPage,
  removeLocalMessage,
  replaceWithPage,
} from './timeline-window.ts';

function idsOf(window: ConversationWindow): string[] {
  return window.items.map((item) => item.id);
}

function toolItem(seqStart: number, seqEnd: number, status: 'running' | 'completed'): ChatItem {
  return {
    id: `seq:${seqStart}`,
    kind: 'tool.shell',
    provider: 'claude',
    turnId: null,
    at: '2026-12-04T00:00:00.000Z',
    position: { epoch: 'timeline-1', seqStart, seqEnd },
    data: {
      callId: 'call-1',
      name: 'Bash',
      status,
      error: null,
      detail: { type: 'shell', command: 'ls' },
    },
  };
}

const sending = (messageId: string, text = '在吗') =>
  addLocalMessage(EMPTY_WINDOW, { messageId, text, images: [], at: '2026-12-04T00:00:00.000Z' });

describe('整段替换和补缺', () => {
  test('整份按 seqStart 排好，两头的游标和「还有更老的」取这一页的', () => {
    const page = pageOf([assistantItem(5, 'b'), assistantItem(2, 'a')], { hasOlder: true });
    const window = replaceWithPage(EMPTY_WINDOW, page, cursorOf(5));
    expect(idsOf(window)).toEqual(['seq:2', 'seq:5']);
    expect(window).toMatchObject({ epoch: 'timeline-1', end: cursorOf(5), hasOlder: true });
  });

  test('整段替换时还没回声的本地消息留着，回声到了的去掉', () => {
    const withLocals = addLocalMessage(sending('m-1'), {
      messageId: 'm-2',
      text: '还在吗',
      images: [],
      at: 'x',
    });
    const window = replaceWithPage(
      withLocals,
      pageOf([assistantItem(1, 'a'), userItem(2, '在吗', 'm-1')]),
      cursorOf(2),
    );
    expect(idsOf(window)).toEqual(['seq:1', 'seq:2', 'local:m-2']);
  });

  test('补缺时逐条并进来，最老那头不变；带 reset 的一页整段替换', () => {
    const base = replaceWithPage(
      EMPTY_WINDOW,
      pageOf([assistantItem(3, 'a')], { hasOlder: true }),
      cursorOf(3),
    );
    const merged = mergePage(base, pageOf([assistantItem(4, 'b')]), cursorOf(4));
    expect(idsOf(merged)).toEqual(['seq:3', 'seq:4']);
    expect(merged).toMatchObject({ start: cursorOf(3), hasOlder: true, end: cursorOf(4) });
    const reset = mergePage(
      merged,
      pageOf([assistantItem(9, 'c')], { isReset: true }),
      cursorOf(9),
    );
    expect(idsOf(reset)).toEqual(['seq:9']);
    expect(reset.hasOlder).toBe(false);
  });
});

describe('增量', () => {
  test('同一个 id 原地替换，位置按 seqStart 不跳：跑了很久的工具调用结束时还在原处', () => {
    const base = replaceWithPage(
      EMPTY_WINDOW,
      pageOf([toolItem(1, 1, 'running'), assistantItem(2, '先说一句')]),
      cursorOf(2),
    );
    const finished = applyItem(base, toolItem(1, 3, 'completed'), cursorOf(3));
    expect(idsOf(finished)).toEqual(['seq:1', 'seq:2']);
    expect(finished.items[0]).toMatchObject({ data: { status: 'completed' } });
    expect(finished.end).toEqual(cursorOf(3));
    const streamed = applyItem(finished, assistantItem(2, '先说一句，再说一句', 4), cursorOf(4));
    expect(streamed.items[1]).toMatchObject({ data: { text: '先说一句，再说一句' } });
    expect(base.items[0]).toMatchObject({ data: { status: 'running' } });
  });

  test('新的一条按 seqStart 插到它的位置', () => {
    const base = replaceWithPage(
      EMPTY_WINDOW,
      pageOf([assistantItem(1, 'a'), assistantItem(4, 'd')]),
      cursorOf(4),
    );
    expect(idsOf(applyItem(base, assistantItem(3, 'c'), cursorOf(5)))).toEqual([
      'seq:1',
      'seq:3',
      'seq:4',
    ]);
  });

  test('回声带着同一个 messageId 时把本地那条原地换掉', () => {
    const window = applyItem(sending('m-1'), userItem(7, '在吗', 'm-1'), cursorOf(7));
    expect(idsOf(window)).toEqual(['seq:7']);
  });
});

describe('撤回', () => {
  test('位置在 fromSeq 或之后的条目去掉，前面的和还没回声的本地消息留着；末尾前进到这条增量的位置', () => {
    const page = pageOf([
      userItem(1, '一', 'm-1'),
      assistantItem(2, '答一'),
      userItem(3, '二', 'm-3'),
      assistantItem(4, '答二'),
    ]);
    const window = applyRetirement(replaceWithPage(sending('m-9'), page, cursorOf(4)), {
      fromSeq: 3,
      cursor: cursorOf(5),
    });
    expect(idsOf(window)).toEqual(['seq:1', 'seq:2', 'local:m-9']);
    expect(window.end).toEqual(cursorOf(5));
    expect(window.start).toEqual(cursorOf(1));
  });

  test('按条目开始的位置算：从 fromSeq 之前开始、后来才合完的那一条留着', () => {
    const page = pageOf([assistantItem(2, '一直在长', 6), assistantItem(4, '后来的')]);
    const window = applyRetirement(replaceWithPage(EMPTY_WINDOW, page, cursorOf(6)), {
      fromSeq: 3,
      cursor: cursorOf(7),
    });
    expect(idsOf(window)).toEqual(['seq:2']);
  });
});

describe('往上翻', () => {
  const base = replaceWithPage(
    EMPTY_WINDOW,
    pageOf([assistantItem(10, 'j')], { hasOlder: true }),
    cursorOf(10),
  );

  test('接得上的一页并到前面，最老那头和「还有更老的」取这一页的', () => {
    const older = prependOlderPage(
      base,
      pageOf([assistantItem(8, 'h'), assistantItem(9, 'i')]),
      cursorOf(10),
    );
    expect(older && idsOf(older)).toEqual(['seq:8', 'seq:9', 'seq:10']);
    expect(older).toMatchObject({ start: cursorOf(8), hasOlder: false });
  });

  test('请求发出后窗口被替换过、换了 epoch、或者游标对不上，这一页扔掉', () => {
    const page = pageOf([assistantItem(8, 'h')]);
    expect(prependOlderPage(base, page, cursorOf(3))).toBeUndefined();
    expect(
      prependOlderPage(
        base,
        pageOf([assistantItem(8, 'h')], { epoch: 'timeline-2' }),
        cursorOf(10),
      ),
    ).toBeUndefined();
    expect(prependOlderPage(base, pageOf([], { isReset: true }), cursorOf(10))).toBeUndefined();
    expect(prependOlderPage(base, pageOf([]), cursorOf(10))).toMatchObject({ start: cursorOf(10) });
  });
});

describe('本地消息', () => {
  test('发送中 → 已发；去掉只去掉本地那条，没有时原样返回', () => {
    const window = sending('m-1');
    expect(window.items[0]).toMatchObject({ id: 'local:m-1', delivery: 'sending', position: null });
    const sent = markLocalMessageSent(window, 'm-1');
    expect(sent.items[0]).toMatchObject({ delivery: 'sent' });
    expect(markLocalMessageSent(sent, 'nope')).toBe(sent);
    expect(removeLocalMessage(sent, 'm-1').items).toEqual([]);
    expect(removeLocalMessage(sent, 'nope')).toBe(sent);
  });
});
