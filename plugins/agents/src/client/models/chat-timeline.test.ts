import { describe, expect, test } from 'vitest';
import { localItem, reasoningItem, replyItem, toolItem, userItem } from './chat-test-data.ts';
import { isLocalMessage, timelineRowsOf, toolGroupKey, type TimelineRow } from './chat-timeline.ts';

function shapeOf(rows: readonly TimelineRow[]): string[] {
  return rows.map((row) =>
    row.kind === 'item' ? `${row.item.kind}${row.isNested ? '(内)' : ''}` : row.kind,
  );
}

describe('时间线的行', () => {
  test('一轮里连续的工具调用合成一组，按类计数；思考和回复不合，组后面是回复，每轮底下一行', () => {
    const items = [
      userItem(1),
      reasoningItem(2),
      toolItem(3, 'read'),
      toolItem(4, 'read'),
      toolItem(5, 'edit'),
      toolItem(6, 'shell'),
      replyItem(7),
    ];
    const rows = timelineRowsOf({ items, isRunning: false, expandedKeys: [] });
    expect(shapeOf(rows)).toEqual([
      'message.user',
      'reasoning',
      'tools',
      'message.assistant',
      'changes',
      'footer',
    ]);
    const group = rows[2];
    expect(group).toMatchObject({
      kind: 'tools',
      summary: { read: 2, edit: 1, shell: 1 },
      failedCount: 0,
      isRunning: false,
    });
  });

  test('连着起的子 agent 合成一张卡，按调用的先后；中间隔了别的就各算一批', () => {
    const items = [
      userItem(1),
      toolItem(2, 'subAgent'),
      toolItem(3, 'subAgent'),
      reasoningItem(4),
      toolItem(5, 'subAgent'),
      replyItem(6),
    ];
    const rows = timelineRowsOf({ items, isRunning: false, expandedKeys: [] });
    expect(shapeOf(rows)).toEqual([
      'message.user',
      'subagents',
      'reasoning',
      'subagents',
      'message.assistant',
      'footer',
    ]);
    const batches = rows.flatMap((row) =>
      row.kind === 'subagents' ? [row.calls.map((call) => call.data.callId)] : [],
    );
    expect(batches).toEqual([['call-2', 'call-3'], ['call-5']]);
  });

  test('改过文件的一轮，说完才在末尾列出来；没成功的步数记在摘要上', () => {
    const items = [userItem(1), toolItem(2, 'edit'), toolItem(3, 'read', 'failed')];
    const running = timelineRowsOf({ items, isRunning: true, expandedKeys: [] });
    expect(shapeOf(running)).toEqual(['message.user', 'tools', 'footer']);
    const done = timelineRowsOf({ items, isRunning: false, expandedKeys: [] });
    expect(shapeOf(done)).toEqual(['message.user', 'tools', 'changes', 'footer']);
    expect(done[1]).toMatchObject({ failedCount: 1 });
    expect(done[2]).toMatchObject({ changes: [{ filePath: '/repo/a.ts' }] });
  });

  test('末尾带上引擎给的统计；在跑的那一轮从引擎说的时间开始计', () => {
    const metrics = [{ label: 'Elapsed', value: '3s' }];
    const items = [userItem(1), replyItem(2, '好了', metrics), userItem(3), replyItem(4)];
    const runningSince = 12_345;
    const rows = timelineRowsOf({ items, isRunning: true, runningSince, expandedKeys: [] });
    const footers = rows.filter((row) => row.kind === 'footer');
    expect(footers.map((footer) => footer.metrics)).toEqual([metrics, []]);
    expect(footers.map((footer) => footer.startedAt === runningSince)).toEqual([false, true]);
  });

  test('计划不合进工具组，把前后的工具调用隔成两组', () => {
    const items = [userItem(1), toolItem(2, 'read'), toolItem(3, 'plan'), toolItem(4, 'search')];
    const rows = timelineRowsOf({ items, isRunning: false, expandedKeys: [] });
    expect(shapeOf(rows)).toEqual(['message.user', 'tools', 'tool.plan', 'tools', 'footer']);
  });

  test('展开的组后面跟着组里的每一步，标成组里的；组的键按第一步，组长了也不变', () => {
    const items = [userItem(1), toolItem(2, 'read'), toolItem(3, 'unknown')];
    const key = toolGroupKey('seq:2');
    const rows = timelineRowsOf({ items, isRunning: false, expandedKeys: [key] });
    expect(shapeOf(rows)).toEqual([
      'message.user',
      'tools',
      'tool.read(内)',
      'tool.unknown(内)',
      'footer',
    ]);
    expect(rows[1]).toMatchObject({ key, isExpanded: true, summary: { read: 1, other: 1 } });
    const longer = timelineRowsOf({
      items: [...items, toolItem(4, 'shell')],
      isRunning: false,
      expandedKeys: [key],
    });
    expect(longer[1]?.key).toBe(key);
  });

  test('有一步在跑时组标成在跑；对话在跑时最后一条在长，最后一轮底下是在跑的那种', () => {
    const items = [userItem(1), replyItem(2), userItem(3), toolItem(4, 'shell', 'running')];
    const rows = timelineRowsOf({ items, isRunning: true, expandedKeys: [toolGroupKey('seq:4')] });
    const footers = rows.filter((row) => row.kind === 'footer');
    expect(footers.map((row) => row.activity)).toEqual([null, 'running']);
    expect(rows.find((row) => row.kind === 'tools')).toMatchObject({ isRunning: true });
    const streaming = rows.filter((row) => row.kind === 'item' && row.isStreaming);
    expect(streaming.map((row) => row.key)).toEqual(['seq:4']);
  });

  test('在跑的一组没点开时露出最近三步，跑完收成一行；在等你处理时底下那行写在等', () => {
    const steps = [2, 3, 4, 5].map((seq) => toolItem(seq, 'read'));
    const running = [userItem(1), ...steps, toolItem(6, 'shell', 'running')];
    const keysOf = (items: typeof running, isRunning: boolean) =>
      timelineRowsOf({ items, isRunning, isWaitingForUser: true, expandedKeys: [] })
        .filter((row) => row.kind === 'item' && row.isNested)
        .map((row) => row.key);
    expect(keysOf(running, true)).toEqual(['seq:4', 'seq:5', 'seq:6']);
    expect(keysOf([userItem(1), ...steps], false)).toEqual([]);
    const rows = timelineRowsOf({
      items: running,
      isRunning: true,
      isWaitingForUser: true,
      expandedKeys: [],
    });
    expect(rows.at(-1)).toMatchObject({ kind: 'footer', activity: 'waiting' });
  });

  test('只有自己刚发的消息、还没回复：跑着时底下有在跑的一行，没跑时什么都没有', () => {
    const items = [replyItem(1), localItem('刚发的')];
    expect(shapeOf(timelineRowsOf({ items, isRunning: true, expandedKeys: [] }))).toEqual([
      'message.assistant',
      'footer',
      'message.user',
      'footer',
    ]);
    expect(
      shapeOf(timelineRowsOf({ items: [localItem('刚发的')], isRunning: false, expandedKeys: [] })),
    ).toEqual(['message.user']);
  });

  test('每轮底下的用时从这一轮第一条算到最后一条，复制这一轮是这一轮的回复接起来', () => {
    const items = [
      userItem(1),
      replyItem(2, '第一段'),
      toolItem(3, 'read'),
      replyItem(6, '第二段'),
    ];
    const footer = timelineRowsOf({ items, isRunning: false, expandedKeys: [] }).at(-1);
    expect(footer).toMatchObject({ kind: 'footer', copyText: '第一段\n\n第二段' });
    if (footer?.kind !== 'footer') {
      throw new Error('最后一行应该是每轮底下那一行');
    }
    expect(footer.endedAt - footer.startedAt).toBe(5000);
  });

  test('认得出自己刚发、还没回声的消息', () => {
    expect(isLocalMessage(localItem('a'))).toBe(true);
    expect(isLocalMessage(userItem(1))).toBe(false);
  });
});
