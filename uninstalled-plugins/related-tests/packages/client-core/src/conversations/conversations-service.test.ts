import type { Agent, ProviderChoice } from '@openatelier/protocol';
import { describe, expect, test, vi } from 'vitest';
import { settle, TEST_HOST_ID } from '../hosts/testing.ts';
import type { ConversationKey } from '@openatelier/sdk';
import {
  agentIdOf,
  agentOf,
  assistantItem,
  createTestConversations,
  cursorOf,
  EMPTY_QUEUE,
  pageOf,
  TEST_EPOCH,
  TEST_WORKSPACE,
  userItem,
  type TestConversations,
} from './testing.ts';

const hostId = TEST_HOST_ID;
const AGENT = agentIdOf(1);
const KEY: ConversationKey = { hostId, agentId: AGENT };
const CLAUDE: ProviderChoice = { provider: 'claude' };
const CODEX: ProviderChoice = { provider: 'codex', model: 'gpt-5' };

function openList(setup: TestConversations, agents: readonly Agent[]): void {
  setup.peer.open('agents.list', { data: { items: agents }, epoch: 'boot-1', seq: 1 });
}

/** 一个后台有的对话，有人要全文，条目流和排队都开过场。 */
function openLive(setup: TestConversations, agent: Agent = agentOf(AGENT)) {
  const lease = setup.conversations.acquire(KEY, { isFull: true });
  openList(setup, [agent]);
  setup.peer.open('agents.timeline', {
    data: pageOf([assistantItem(1, '你好')], { hasOlder: true }),
    epoch: TEST_EPOCH,
    seq: 1,
  });
  setup.peer.open('agents.queue', { data: EMPTY_QUEUE, epoch: 'boot-1', seq: 1 });
  setup.peer.open('agents.backgroundWork', { data: { items: [] }, epoch: 'boot-1', seq: 1 });
  setup.peer.open('agents.subagents', { data: { items: [] }, epoch: 'boot-1', seq: 1 });
  return lease;
}

/** 开场那一条（seq 1）之后，host 再推一条 seq 3 的回复。 */
function pushThirdItem(setup: TestConversations): void {
  setup.peer.event('agents.timeline', {
    data: { kind: 'item', item: assistantItem(3, '第三') },
    epoch: TEST_EPOCH,
    prevSeq: 1,
    seq: 3,
  });
}

function itemIds(setup: TestConversations, key: ConversationKey = KEY): string[] {
  return setup.conversations.get(key)?.window.items.map((item) => item.id) ?? [];
}

describe('引用计数和订阅', () => {
  test('两个使用者只有一条订阅；引用计数归零才释放', () => {
    const setup = createTestConversations();
    const first = setup.conversations.acquire(KEY, { isFull: true });
    const second = setup.conversations.acquire(KEY, { isFull: true });
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(1);
    expect(setup.peer.subscriptions('agents.timeline')).toHaveLength(1);
    expect(setup.peer.subscriptions('agents.queue')).toHaveLength(1);
    expect(setup.peer.subscriptions('agents.backgroundWork')).toHaveLength(1);
    expect(setup.peer.subscriptions('agents.subagents')).toHaveLength(1);
    expect(setup.peer.subscriptions('agents.list')[0]?.args).toEqual({});

    first.release();
    first.release();
    expect(setup.peer.subscriptions('agents.timeline')).toHaveLength(1);
    expect(setup.conversations.get(KEY)).toBeDefined();

    second.release();
    expect(setup.peer.subscriptions('agents.timeline')).toEqual([]);
    expect(setup.peer.subscriptions('agents.queue')).toEqual([]);
    expect(setup.peer.subscriptions('agents.backgroundWork')).toEqual([]);
    expect(setup.peer.subscriptions('agents.subagents')).toEqual([]);
    expect(setup.peer.subscriptions('agents.list')).toEqual([]);
    expect(setup.conversations.get(KEY)).toBeUndefined();
    expect(() => setup.conversations.subscribe(KEY, vi.fn())).toThrow('先 acquire');
  });

  test('只在有人要全文时订条目流和排队；全文放手后条目留着，再要时从游标续', () => {
    const setup = createTestConversations();
    const summary = setup.conversations.acquire(KEY, { isFull: false });
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(1);
    expect(setup.peer.subscriptions('agents.timeline')).toEqual([]);
    expect(setup.conversations.get(KEY)?.sync).toBe('idle');

    const full = openLive(setup);
    expect(setup.conversations.get(KEY)?.sync).toBe('live');
    full.release();
    expect(setup.peer.subscriptions('agents.timeline')).toEqual([]);
    expect(itemIds(setup)).toEqual(['seq:1']);

    setup.conversations.acquire(KEY, { isFull: true });
    expect(setup.peer.subscriptions('agents.timeline')[0]?.cursor).toEqual(cursorOf(1));
    expect(setup.conversations.get(KEY)?.sync).toBe('loading');
    summary.release();
  });

  test('同步状态：断线是 offline，被拒是 error', () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.peer.socket().drop();
    expect(setup.conversations.get(KEY)?.sync).toBe('offline');
    setup.scheduler.advance(1500);
    setup.peer.accept();
    const timeline = setup.peer.subscriptions('agents.timeline')[0];
    setup.peer.socket().push({
      t: 'sub.closed',
      id: timeline?.id ?? '',
      error: { code: 'PERMISSION_DENIED', message: '不让看' },
    });
    expect(setup.conversations.get(KEY)?.sync).toBe('error');
  });
});

describe('对话本身', () => {
  test('来自每台 host 一条的列表订阅，变化原地更新', () => {
    const setup = createTestConversations();
    const listener = vi.fn<() => void>();
    setup.conversations.acquire(KEY, { isFull: false });
    setup.conversations.subscribe(KEY, listener);
    setup.conversations.acquire({ hostId, agentId: agentIdOf(2) }, { isFull: false });
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(1);
    openList(setup, [agentOf(AGENT, { title: '旧标题' }), agentOf(agentIdOf(2))]);
    expect(setup.conversations.get(KEY)?.agent?.title).toBe('旧标题');
    setup.peer.event('agents.list', {
      data: { kind: 'upsert', agent: agentOf(AGENT, { title: '新标题', status: 'running' }) },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    expect(setup.conversations.get(KEY)?.agent).toMatchObject({
      title: '新标题',
      status: 'running',
    });
    expect(listener).toHaveBeenCalled();
  });

  test('列表里没有的按 id 查：查到的（比如归档了）用它，查不到就是 missing', async () => {
    const setup = createTestConversations();
    const archived = { hostId, agentId: agentIdOf(3) };
    setup.conversations.acquire(KEY, { isFull: true });
    setup.conversations.acquire(archived, { isFull: false });
    openList(setup, []);
    expect(setup.peer.requests('agents.get').map((frame) => frame.input)).toEqual([
      { agentId: AGENT },
      { agentId: archived.agentId },
    ]);
    setup.peer.reply('agents.get', { error: { code: 'NOT_FOUND', message: '没有' } });
    setup.peer.reply('agents.get', {
      output: agentOf(archived.agentId, { archivedAt: '2026-12-03T00:00:00.000Z' }),
    });
    await settle();
    expect(setup.conversations.get(KEY)?.phase).toBe('missing');
    expect(setup.peer.subscriptions('agents.timeline')).toEqual([]);
    expect(setup.conversations.get(archived)?.agent?.archivedAt).toBe('2026-12-03T00:00:00.000Z');
  });

  test('从列表里去掉了（归档）再按 id 查一次；条目流说没有这个对话也是 missing', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.peer.event('agents.list', {
      data: { kind: 'remove', agentId: AGENT },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    setup.peer.reply('agents.get', {
      output: agentOf(AGENT, { archivedAt: '2026-12-04T01:00:00.000Z' }),
    });
    await settle();
    expect(setup.conversations.get(KEY)?.agent?.archivedAt).toBe('2026-12-04T01:00:00.000Z');

    const timeline = setup.peer.subscriptions('agents.timeline')[0];
    setup.peer.socket().push({
      t: 'sub.closed',
      id: timeline?.id ?? '',
      error: { code: 'NOT_FOUND', message: '删了' },
    });
    expect(setup.conversations.get(KEY)?.phase).toBe('missing');
    await expect(
      setup.conversations.send(KEY, { activeTurnBehavior: 'queue' }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('条目窗口', () => {
  test('原地刷新（一轮跑完给回复补上统计）：那一条换成带统计的，窗口的末尾位置不动', () => {
    const setup = createTestConversations();
    openLive(setup);
    const turnMetrics = [{ label: 'Elapsed', value: '1.2s' }];
    setup.peer.event('agents.timeline', {
      data: { kind: 'item', item: { ...assistantItem(1, '你好'), turnMetrics } },
      epoch: TEST_EPOCH,
      prevSeq: 1,
      seq: 1,
    });
    const window = setup.conversations.get(KEY)?.window;
    expect(window?.items).toEqual([{ ...assistantItem(1, '你好'), turnMetrics }]);
    expect(window?.end).toEqual(cursorOf(1));
  });

  test('撤回的增量：位置在它之后的条目离开窗口，末尾前进', () => {
    const setup = createTestConversations();
    openLive(setup);
    pushThirdItem(setup);
    setup.peer.event('agents.timeline', {
      data: { kind: 'retire', fromSeq: 3 },
      epoch: TEST_EPOCH,
      prevSeq: 3,
      seq: 4,
    });
    expect(itemIds(setup)).toEqual(['seq:1']);
    expect(setup.conversations.get(KEY)?.window.end).toEqual(cursorOf(4));
  });

  test('按 seqStart 排序、原地更新、整段替换', () => {
    const setup = createTestConversations();
    openLive(setup);
    pushThirdItem(setup);
    setup.peer.event('agents.timeline', {
      data: { kind: 'item', item: assistantItem(1, '你好，补全了', 4) },
      epoch: TEST_EPOCH,
      prevSeq: 3,
      seq: 4,
    });
    expect(itemIds(setup)).toEqual(['seq:1', 'seq:3']);
    expect(setup.conversations.get(KEY)?.window.items[0]).toMatchObject({
      data: { text: '你好，补全了' },
    });

    setup.peer.socket().push({
      t: 'sub.reset',
      id: setup.peer.subscriptions('agents.timeline')[0]?.id ?? '',
      reason: 'epoch-changed',
    });
    setup.peer.open('agents.timeline', {
      data: pageOf([assistantItem(20, '最后一页')]),
      epoch: TEST_EPOCH,
      seq: 20,
      reason: 'cursor-expired',
    });
    expect(itemIds(setup)).toEqual(['seq:20']);
  });

  test('往上翻并进共享窗口：两处同时翻只发一次请求，另一处直接看到', async () => {
    const setup = createTestConversations();
    openLive(setup);
    const other = setup.conversations.acquire(KEY, { isFull: true });
    const first = setup.conversations.loadOlder(KEY);
    const second = setup.conversations.loadOlder(other.key);
    expect(second).toBe(first);
    expect(setup.conversations.get(KEY)?.window.isLoadingOlder).toBe(true);
    expect(setup.peer.requests('agents.fetchTimeline').map((frame) => frame.input)).toEqual([
      { agentId: AGENT, direction: 'before', cursor: cursorOf(1) },
    ]);
    setup.peer.reply('agents.fetchTimeline', { output: pageOf([assistantItem(0, '更早')]) });
    await first;
    expect(itemIds(setup, other.key)).toEqual(['seq:0', 'seq:1']);
    expect(setup.conversations.get(KEY)?.window).toMatchObject({
      isLoadingOlder: false,
      hasOlder: false,
    });
    await setup.conversations.loadOlder(KEY);
    expect(setup.peer.requests('agents.fetchTimeline')).toEqual([]);
  });
});

describe('排队', () => {
  test('镜像 host 的排队，含挂起状态', () => {
    const setup = createTestConversations();
    openLive(setup);
    const held = {
      held: true,
      items: [
        {
          id: 'q-1',
          enqueuedAt: '2026-12-04T00:00:00.000Z',
          text: '等会儿',
          held: true,
          state: 'queued' as const,
        },
      ],
    };
    setup.peer.event('agents.queue', { data: held, epoch: 'boot-1', prevSeq: 1, seq: 2 });
    expect(setup.conversations.get(KEY)?.queue).toEqual(held);
  });
});

describe('后台任务', () => {
  const devServer = {
    id: 'bg-1',
    kind: 'shell',
    description: '起开发服务',
    command: 'pnpm dev',
    startedAt: '2026-12-04T00:00:00.000Z',
    canStop: true,
  };

  test('没订到之前是 null；镜像 host 推来的整份', () => {
    const setup = createTestConversations();
    setup.conversations.acquire(KEY, { isFull: true });
    openList(setup, [agentOf(AGENT)]);
    expect(setup.conversations.get(KEY)?.backgroundWork).toBeNull();
    setup.peer.open('agents.backgroundWork', { data: { items: [] }, epoch: 'boot-1', seq: 1 });
    expect(setup.conversations.get(KEY)?.backgroundWork).toEqual([]);
    setup.peer.event('agents.backgroundWork', {
      data: { items: [devServer] },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    expect(setup.conversations.get(KEY)?.backgroundWork).toEqual([devServer]);
  });

  test('停一件：交给 host；host 说不行就照实失败', async () => {
    const setup = createTestConversations();
    openLive(setup);
    const stopping = setup.conversations.stopBackgroundWork(KEY, 'bg-1');
    expect(setup.peer.requests('agents.stopBackgroundWork')[0]?.input).toMatchObject({
      agentId: AGENT,
      itemId: 'bg-1',
    });
    setup.peer.reply('agents.stopBackgroundWork', { output: {} });
    await expect(stopping).resolves.toBeUndefined();

    const failing = setup.conversations.stopBackgroundWork(KEY, 'bg-2');
    setup.peer.reply('agents.stopBackgroundWork', {
      error: { code: 'CONFLICT', message: '这件后台任务不能停' },
    });
    await expect(failing).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

const SUBAGENT = {
  id: 'sub-1',
  parentSubagentId: null,
  provider: 'claude',
  title: 'general-purpose',
  description: '查一下',
  subtitle: null,
  status: 'running' as const,
  createdAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
  toolCallId: 'sub-1',
};

describe('子 agent', () => {
  test('列表：没订到之前是 null；开场整份，之后按 id 新增、替换、去掉', () => {
    const setup = createTestConversations();
    setup.conversations.acquire(KEY, { isFull: true });
    openList(setup, [agentOf(AGENT)]);
    expect(setup.conversations.get(KEY)?.subagents).toBeNull();
    setup.peer.open('agents.subagents', { data: { items: [SUBAGENT] }, epoch: 'boot-1', seq: 1 });
    expect(setup.conversations.get(KEY)?.subagents).toEqual([SUBAGENT]);
    const second = { ...SUBAGENT, id: 'sub-2', toolCallId: 'sub-2' };
    const events = [
      { kind: 'upsert', subagent: second },
      { kind: 'upsert', subagent: { ...SUBAGENT, status: 'completed' } },
      { kind: 'remove', subagentId: 'sub-2' },
    ] as const;
    events.forEach((data, index) => {
      setup.peer.event('agents.subagents', {
        data,
        epoch: 'boot-1',
        prevSeq: index + 1,
        seq: index + 2,
      });
    });
    expect(setup.conversations.get(KEY)?.subagents).toEqual([{ ...SUBAGENT, status: 'completed' }]);
  });

  test('看一个子 agent 的过程：开场整份、增量原地更新；两处共用一条订阅，都放手才撤', () => {
    const setup = createTestConversations();
    openLive(setup);
    const first = setup.conversations.watchSubagent(KEY, 'sub-1');
    const second = setup.conversations.watchSubagent(KEY, 'sub-1');
    const subscriptions = setup.peer.subscriptions('agents.subagentTimeline');
    expect(subscriptions.map((frame) => frame.args)).toEqual([
      { agentId: AGENT, subagentId: 'sub-1' },
    ]);
    expect(first.current().sync).toBe('loading');
    setup.peer.open('agents.subagentTimeline', {
      data: pageOf([userItem(1, '查一下', null)]),
      epoch: TEST_EPOCH,
      seq: 1,
    });
    const changed = vi.fn<() => void>();
    second.subscribe(changed);
    setup.peer.event('agents.subagentTimeline', {
      data: { kind: 'item', item: assistantItem(2, '查到了') },
      epoch: TEST_EPOCH,
      prevSeq: 1,
      seq: 2,
    });
    expect(changed).toHaveBeenCalled();
    expect(second.current()).toMatchObject({ sync: 'live', window: { end: cursorOf(2) } });
    expect(first.current().window.items.map((item) => item.id)).toEqual(['seq:1', 'seq:2']);
    first.release();
    expect(setup.peer.subscriptions('agents.subagentTimeline')).toHaveLength(1);
    second.release();
    second.release();
    expect(setup.peer.subscriptions('agents.subagentTimeline')).toEqual([]);
  });

  test('往上翻：带最老那头的游标问 host，接得上的一页并到前面；没有更老的就不问', async () => {
    const setup = createTestConversations();
    openLive(setup);
    const lease = setup.conversations.watchSubagent(KEY, 'sub-1');
    setup.peer.open('agents.subagentTimeline', {
      data: pageOf([assistantItem(5, '后来的')], { hasOlder: true }),
      epoch: TEST_EPOCH,
      seq: 5,
    });
    const loading = lease.loadOlder();
    expect(lease.current().window.isLoadingOlder).toBe(true);
    expect(setup.peer.requests('agents.fetchSubagentTimeline')[0]?.input).toMatchObject({
      agentId: AGENT,
      subagentId: 'sub-1',
      direction: 'before',
      cursor: cursorOf(5),
    });
    setup.peer.reply('agents.fetchSubagentTimeline', {
      output: pageOf([assistantItem(2, '早先的')]),
    });
    await loading;
    expect(lease.current().window).toMatchObject({ isLoadingOlder: false, hasOlder: false });
    expect(lease.current().window.items.map((item) => item.id)).toEqual(['seq:2', 'seq:5']);
    await lease.loadOlder();
    // 上一次的请求已经答过了，没有再发新的
    expect(setup.peer.requests('agents.fetchSubagentTimeline')).toEqual([]);
  });

  test('host 说没有这个子 agent：sync 是 error；断线时是 offline', () => {
    const setup = createTestConversations();
    openLive(setup);
    const lease = setup.conversations.watchSubagent(KEY, 'sub-9');
    const timeline = setup.peer.subscriptions('agents.subagentTimeline')[0];
    setup.peer.socket().push({
      t: 'sub.closed',
      id: timeline?.id ?? '',
      error: { code: 'NOT_FOUND', message: '没有子 agent sub-9' },
    });
    expect(lease.current().sync).toBe('error');
    const other = setup.conversations.watchSubagent(KEY, 'sub-1');
    setup.peer.socket().drop();
    expect(other.current().sync).toBe('offline');
  });
});

describe('撤回', () => {
  test('交给 host，带着消息的 id 和撤哪一种；host 说不行就照实失败', async () => {
    const setup = createTestConversations();
    openLive(setup);
    const rewinding = setup.conversations.rewind(KEY, { messageId: 'm-1', mode: 'both' });
    expect(setup.peer.requests('agents.rewind')[0]?.input).toMatchObject({
      agentId: AGENT,
      messageId: 'm-1',
      mode: 'both',
    });
    setup.peer.reply('agents.rewind', { output: {} });
    await expect(rewinding).resolves.toBeUndefined();

    const failing = setup.conversations.rewind(KEY, { messageId: 'm-1', mode: 'files' });
    setup.peer.reply('agents.rewind', {
      error: { code: 'CONFLICT', message: '不支持', details: { reason: 'unsupported' } },
    });
    await expect(failing).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'unsupported' },
    });
  });
});

/** 一份写好了文字、选好了目录和提供方的草稿。 */
function draftWithText(setup: TestConversations) {
  const lease = setup.conversations.createDraft({ hostId });
  setup.conversations.setDraft(lease.key, {
    text: '  帮我看看  ',
    workspaceId: TEST_WORKSPACE,
    choice: CLAUDE,
  });
  return lease.key;
}

const CHAT_HISTORY = {
  kind: 'chatHistory' as const,
  title: 'Chat history',
  text: '<chat-history-summary>两轮</chat-history-summary>',
  itemCount: 4,
  sourceAgentId: AGENT,
};

const UPLOADED_IMAGE = {
  kind: 'uploadedFile' as const,
  role: 'image' as const,
  id: 'upload_1',
  name: 'shot.png',
  mimeType: 'image/png',
  size: 2048,
  path: '/data/oa/engine/uploads/upload_1/shot.png',
};
const UPLOADED_FILE = {
  kind: 'uploadedFile' as const,
  role: 'file' as const,
  id: 'upload_2',
  name: 'notes.md',
  mimeType: 'text/markdown',
  size: 12,
  path: '/data/oa/engine/uploads/upload_2/notes.md',
};

describe('附件', () => {
  test('一个个交给这个对话所在的 host，都交好了按顺序加到草稿附件的最后', async () => {
    const setup = createTestConversations();
    const { key } = setup.conversations.createDraft({ hostId, attachments: [CHAT_HISTORY] });
    const attaching = setup.conversations.attach(key, [
      { kind: 'path', path: '/data/me/shot.png' },
      { kind: 'data', name: 'notes.md', mimeType: 'text/markdown', data: 'IyDnrJTorrA=' },
    ]);
    expect(setup.peer.requests('agents.uploadAttachment').map((each) => each.input)).toEqual([
      { source: { kind: 'path', path: '/data/me/shot.png' } },
    ]);
    setup.peer.reply('agents.uploadAttachment', { output: { attachment: UPLOADED_IMAGE } });
    await vi.waitFor(() => expect(setup.peer.requests('agents.uploadAttachment')).toHaveLength(1));
    expect(setup.conversations.get(key)?.draft.attachments).toEqual([CHAT_HISTORY]);
    setup.peer.reply('agents.uploadAttachment', { output: { attachment: UPLOADED_FILE } });
    await attaching;
    expect(setup.conversations.get(key)?.draft.attachments).toEqual([
      CHAT_HISTORY,
      UPLOADED_IMAGE,
      UPLOADED_FILE,
    ]);
  });

  test('有一个没交成：整批不加，抛那个错误', async () => {
    const setup = createTestConversations();
    openLive(setup);
    const attaching = setup.conversations.attach(KEY, [
      { kind: 'path', path: '/data/me/shot.png' },
      { kind: 'path', path: '/data/me/huge.mov' },
    ]);
    setup.peer.reply('agents.uploadAttachment', { output: { attachment: UPLOADED_IMAGE } });
    await vi.waitFor(() => expect(setup.peer.requests('agents.uploadAttachment')).toHaveLength(1));
    setup.peer.reply('agents.uploadAttachment', {
      error: { code: 'INVALID_INPUT', message: '太大', details: { reason: 'tooLarge' } },
    });
    await expect(attaching).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(setup.conversations.get(KEY)?.draft.attachments).toEqual([]);
  });

  test('交的时候草稿被放手了：不加，也不报错', async () => {
    const setup = createTestConversations();
    const lease = setup.conversations.createDraft({ hostId });
    const attaching = setup.conversations.attach(lease.key, [
      { kind: 'path', path: '/data/me/shot.png' },
    ]);
    lease.release();
    setup.peer.reply('agents.uploadAttachment', { output: { attachment: UPLOADED_IMAGE } });
    await expect(attaching).resolves.toBeUndefined();
    expect(setup.conversations.get(lease.key)).toBeUndefined();
  });

  test('只有附件没有文字也能发：附件随消息交出去，自己刚发的那条带着图片（文件不带）', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.setDraft(KEY, { attachments: [UPLOADED_IMAGE, UPLOADED_FILE] });
    const sending = setup.conversations.send(KEY, { activeTurnBehavior: 'queue' });
    expect(setup.conversations.get(KEY)?.draft.attachments).toEqual([]);
    const local = setup.conversations.get(KEY)?.window.items.at(-1);
    const { kind: _kind, role: _role, ...stored } = UPLOADED_IMAGE;
    expect(local?.data).toMatchObject({ text: '', images: [stored] });
    const request = setup.peer.reply('agents.send', { output: { deliveryStatus: 'sent' } });
    await sending;
    expect(request.input).toMatchObject({
      message: { text: '', attachments: [UPLOADED_IMAGE, UPLOADED_FILE] },
    });
  });
});

describe('分叉', () => {
  test('取那段历史，新建一份草稿：同一台 host、同一个目录，CLI、模型、强度、模式跟原对话一样，附件是那段历史', async () => {
    const setup = createTestConversations();
    openLive(
      setup,
      agentOf(AGENT, { model: 'opus', thinkingOptionId: 'high', currentModeId: 'plan' }),
    );
    const forking = setup.conversations.fork(KEY, { epoch: TEST_EPOCH, seq: 1 });
    expect(setup.peer.requests('agents.forkContext')[0]?.input).toEqual({
      agentId: AGENT,
      boundary: { epoch: TEST_EPOCH, seq: 1 },
    });
    setup.peer.reply('agents.forkContext', { output: { attachment: CHAT_HISTORY } });
    const lease = await forking;
    expect(lease.key.agentId).not.toBe(AGENT);
    expect(setup.conversations.get(lease.key)).toMatchObject({
      hostId,
      phase: 'draft',
      draft: {
        text: '',
        workspaceId: agentOf(AGENT).workspaceId,
        choice: { provider: 'claude', model: 'opus', thinkingOptionId: 'high', modeId: 'plan' },
        attachments: [CHAT_HISTORY],
      },
    });
  });

  test('取不到历史：失败，不留草稿', async () => {
    const setup = createTestConversations();
    openLive(setup);
    const forking = setup.conversations.fork(KEY, undefined);
    expect(setup.peer.requests('agents.forkContext')[0]?.input).toEqual({ agentId: AGENT });
    setup.peer.reply('agents.forkContext', {
      error: { code: 'CONFLICT', message: '取不到', details: { reason: 'rejected' } },
    });
    await expect(forking).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(setup.conversations.get({ hostId, agentId: agentIdOf(101) })).toBeUndefined();
  });

  test('草稿上的附件随第一条消息交出去，草稿上清掉；没发成放回去；setDraft 能去掉', async () => {
    const setup = createTestConversations();
    const lease = setup.conversations.createDraft({
      hostId,
      workspaceId: TEST_WORKSPACE,
      choice: CLAUDE,
      attachments: [CHAT_HISTORY],
    });
    const { key } = lease;
    setup.conversations.setDraft(key, { text: '接着说' });
    const failing = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    expect(setup.conversations.get(key)?.draft.attachments).toEqual([]);
    const request = setup.peer.reply('agents.create', {
      error: { code: 'INTERNAL', message: '出错了' },
    });
    expect(request.input).toMatchObject({
      message: { text: '接着说', attachments: [CHAT_HISTORY] },
    });
    await expect(failing).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(setup.conversations.get(key)?.draft.attachments).toEqual([CHAT_HISTORY]);
    setup.conversations.setDraft(key, { attachments: [] });
    const sending = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    const plain = setup.peer.reply('agents.create', { output: agentOf(key.agentId) });
    await sending;
    expect(plain.input).not.toHaveProperty('message.attachments');
  });
});

describe('新对话', () => {
  test('草稿：客户端先生成 UUID；没选提供方、没有内容时发不出去', async () => {
    const setup = createTestConversations();
    const { key } = setup.conversations.createDraft({ hostId });
    expect(key.agentId).toBe(agentIdOf(101));
    expect(setup.conversations.get(key)).toMatchObject({
      phase: 'draft',
      agent: null,
      sync: 'idle',
    });
    const send = () => setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    await expect(send()).rejects.toThrow('先选一个提供方');
    setup.conversations.setDraft(key, { choice: CLAUDE });
    await expect(send()).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(setup.peer.requests()).toEqual([]);
    expect(() => setup.conversations.stageSwitch(key, CODEX)).toThrow('草稿直接改 choice');
  });

  test('没选目录也能发：建对话不带 workspaceId，由 host 建这个对话的私有目录（需求 0041）', async () => {
    const setup = createTestConversations();
    const { key } = setup.conversations.createDraft({ hostId });
    setup.conversations.setDraft(key, { text: '不放项目', choice: CLAUDE });
    const sending = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    const request = setup.peer.reply('agents.create', { output: agentOf(key.agentId) });
    await expect(sending).resolves.toBe('created');
    expect(request.input).toEqual({
      provider: 'claude',
      agentId: key.agentId,
      message: { messageId: agentIdOf(102), text: '不放项目' },
    });
    expect(setup.conversations.get(key)).toMatchObject({
      phase: 'live',
      agent: { id: key.agentId },
    });
  });

  test('建对话失败回到草稿、文字还在；用同一个 agentId 和 messageId 重试，建出来后订条目流', async () => {
    const setup = createTestConversations();
    const key = draftWithText(setup);
    setup.conversations.acquire(key, { isFull: true });
    const failing = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    expect(setup.conversations.get(key)).toMatchObject({ phase: 'creating', draft: { text: '' } });
    expect(setup.conversations.get(key)?.window.items[0]).toMatchObject({
      kind: 'message.user',
      delivery: 'sending',
      data: { text: '帮我看看' },
    });
    const firstRequest = setup.peer.reply('agents.create', {
      error: { code: 'INTERNAL', message: '出错了' },
    });
    await expect(failing).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(setup.conversations.get(key)).toMatchObject({
      phase: 'draft',
      draft: { text: '帮我看看' },
    });
    expect(itemIds(setup, key)).toEqual([]);
    expect(setup.peer.subscriptions('agents.timeline')).toEqual([]);

    const retrying = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    const secondRequest = setup.peer.reply('agents.create', { output: agentOf(key.agentId) });
    await expect(retrying).resolves.toBe('created');
    expect(secondRequest.input).toEqual(firstRequest.input);
    expect(firstRequest.input).toEqual({
      provider: 'claude',
      agentId: key.agentId,
      workspaceId: TEST_WORKSPACE,
      message: { messageId: agentIdOf(102), text: '帮我看看' },
    });
    expect(setup.conversations.get(key)).toMatchObject({
      phase: 'live',
      agent: { id: key.agentId },
      draft: { workspaceId: null, choice: null },
    });
    expect(setup.conversations.get(key)?.window.items[0]).toMatchObject({ delivery: 'sent' });
    expect(setup.peer.subscriptions('agents.timeline')).toHaveLength(1);
    expect(() => setup.conversations.setDraft(key, { workspaceId: TEST_WORKSPACE })).toThrow(
      '草稿阶段',
    );
  });

  test('结果不明时先查：后台没有就用同一份请求重发，只建出一个', async () => {
    const setup = createTestConversations();
    const key = draftWithText(setup);
    const sending = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    const [lost] = setup.peer.requests('agents.create');
    setup.peer.socket().drop();
    await expect(sending).rejects.toMatchObject({ code: 'UNKNOWN_OUTCOME' });
    expect(setup.conversations.get(key)?.phase).toBe('creating');
    await expect(
      setup.conversations.send(key, { activeTurnBehavior: 'queue' }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    setup.scheduler.advance(1500);
    setup.peer.accept();
    expect(setup.peer.requests('agents.get').map((frame) => frame.input)).toEqual([
      { agentId: key.agentId },
    ]);
    setup.peer.reply('agents.get', { error: { code: 'NOT_FOUND', message: '没有' } });
    await settle();
    const resent = setup.peer.requests('agents.create');
    expect(resent.map((frame) => frame.input)).toEqual([lost?.input]);
    setup.peer.reply('agents.create', { output: agentOf(key.agentId) });
    await settle();
    expect(setup.conversations.get(key)?.phase).toBe('live');
  });

  test('结果不明时先查：后台已经有了就算建成，不再发', async () => {
    const setup = createTestConversations();
    const key = draftWithText(setup);
    const sending = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    setup.peer.socket().drop();
    await expect(sending).rejects.toMatchObject({ code: 'UNKNOWN_OUTCOME' });
    setup.scheduler.advance(1500);
    setup.peer.accept();
    setup.peer.reply('agents.get', { output: agentOf(key.agentId) });
    await settle();
    expect(setup.conversations.get(key)?.phase).toBe('live');
    expect(setup.peer.requests('agents.create')).toEqual([]);
  });

  test('结果不明后查的时候又断了：等下一次连上再查；重发被拒就回到草稿', async () => {
    const setup = createTestConversations();
    const key = draftWithText(setup);
    const sending = setup.conversations.send(key, { activeTurnBehavior: 'queue' });
    setup.peer.socket().drop();
    await expect(sending).rejects.toMatchObject({ code: 'UNKNOWN_OUTCOME' });
    setup.scheduler.advance(1500);
    setup.peer.accept();
    setup.peer.socket().drop();
    await settle();
    expect(setup.conversations.get(key)?.phase).toBe('creating');
    setup.scheduler.advance(1500);
    setup.peer.accept();
    setup.peer.reply('agents.get', { error: { code: 'NOT_FOUND', message: '没有' } });
    await settle();
    setup.peer.reply('agents.create', { error: { code: 'INVALID_INPUT', message: '目录不在了' } });
    await settle();
    expect(setup.conversations.get(key)).toMatchObject({
      phase: 'draft',
      draft: { text: '帮我看看' },
    });
  });
});

describe('已有对话发消息', () => {
  test('自己刚发的消息先显示「发送中」，回声带着同一个 messageId 时原地换掉', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.setDraft(KEY, { text: '再来' });
    const sending = setup.conversations.send(KEY, { activeTurnBehavior: 'steer' });
    expect(setup.conversations.get(KEY)?.draft.text).toBe('');
    const request = setup.peer.reply('agents.send', { output: { deliveryStatus: 'sent' } });
    expect(request.input).toEqual({
      agentId: AGENT,
      message: { messageId: agentIdOf(101), text: '再来' },
      activeTurnBehavior: 'steer',
    });
    await expect(sending).resolves.toBe('sent');
    expect(itemIds(setup)).toEqual(['seq:1', `local:${agentIdOf(101)}`]);
    expect(setup.conversations.get(KEY)?.window.items[1]).toMatchObject({ delivery: 'sent' });

    setup.peer.event('agents.timeline', {
      data: { kind: 'item', item: userItem(2, '再来', agentIdOf(101)) },
      epoch: TEST_EPOCH,
      prevSeq: 1,
      seq: 2,
    });
    expect(itemIds(setup)).toEqual(['seq:1', 'seq:2']);
  });

  test('一直没回声的保留，重订整段替换也不丢', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.setDraft(KEY, { text: '没回声' });
    const sending = setup.conversations.send(KEY, { activeTurnBehavior: 'interrupt' });
    setup.peer.reply('agents.send', { output: { deliveryStatus: 'sent' } });
    await sending;
    setup.peer.socket().drop();
    setup.scheduler.advance(1500);
    setup.peer.accept();
    setup.peer.open('agents.timeline', {
      data: pageOf([assistantItem(1, '你好')]),
      epoch: TEST_EPOCH,
      seq: 1,
    });
    expect(itemIds(setup)).toEqual(['seq:1', `local:${agentIdOf(101)}`]);
  });

  test('排进队列时去掉本地那条；失败时去掉并把文字放回去，期间改过草稿就不放', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.setDraft(KEY, { text: '排队' });
    const queued = setup.conversations.send(KEY, { activeTurnBehavior: 'queue' });
    setup.peer.reply('agents.send', {
      output: { deliveryStatus: 'queued', queuedMessageId: 'q-1' },
    });
    await expect(queued).resolves.toBe('queued');
    expect(itemIds(setup)).toEqual(['seq:1']);

    setup.conversations.setDraft(KEY, { text: '会失败' });
    const failing = setup.conversations.send(KEY, { activeTurnBehavior: 'queue' });
    setup.peer.reply('agents.send', { error: { code: 'CONFLICT', message: '不行' } });
    await expect(failing).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(itemIds(setup)).toEqual(['seq:1']);
    expect(setup.conversations.get(KEY)?.draft.text).toBe('会失败');

    const edited = setup.conversations.send(KEY, { activeTurnBehavior: 'queue' });
    setup.conversations.setDraft(KEY, { text: '新写的' });
    setup.peer.socket().drop();
    await expect(edited).rejects.toMatchObject({ code: 'UNKNOWN_OUTCOME' });
    expect(setup.conversations.get(KEY)?.draft.text).toBe('新写的');
  });

  test('断线时发不出去：UNAVAILABLE，文字放回草稿', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.peer.socket().drop();
    setup.conversations.setDraft(KEY, { text: '断着呢', attachments: [UPLOADED_IMAGE] });
    await expect(
      setup.conversations.send(KEY, { activeTurnBehavior: 'queue' }),
    ).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(setup.conversations.get(KEY)?.draft).toMatchObject({
      text: '断着呢',
      attachments: [UPLOADED_IMAGE],
    });
  });
});

describe('暂存换提供方', () => {
  test('暂存、选回现在的提供方就是取消', () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.stageSwitch(KEY, CODEX);
    expect(setup.conversations.get(KEY)?.stagedSwitch).toEqual(CODEX);
    setup.conversations.stageSwitch(KEY, CLAUDE);
    expect(setup.conversations.get(KEY)?.stagedSwitch).toBeNull();
    setup.conversations.stageSwitch(KEY, CODEX);
    setup.conversations.stageSwitch(KEY, null);
    expect(setup.conversations.get(KEY)?.stagedSwitch).toBeNull();
  });

  test('对话在别处已经换到了目标提供方：自动作废', () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.stageSwitch(KEY, CODEX);
    setup.peer.event('agents.list', {
      data: { kind: 'upsert', agent: agentOf(AGENT, { provider: 'codex' }) },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    expect(setup.conversations.get(KEY)?.stagedSwitch).toBeNull();
  });

  test('下一条消息连同切换一起提交；换好后清掉暂存、对话换成新的提供方', async () => {
    const setup = createTestConversations();
    openLive(setup);
    setup.conversations.stageSwitch(KEY, CODEX);
    setup.conversations.setDraft(KEY, { text: '换你来' });
    const switching = setup.conversations.send(KEY, { activeTurnBehavior: 'interrupt' });
    const request = setup.peer.reply('agents.switchProvider', {
      output: {
        deliveryStatus: 'switched',
        agent: agentOf(AGENT, { provider: 'codex', model: 'gpt-5' }),
      },
    });
    expect(request.input).toEqual({
      provider: 'codex',
      model: 'gpt-5',
      agentId: AGENT,
      message: { messageId: agentIdOf(101), text: '换你来' },
    });
    await expect(switching).resolves.toBe('switched');
    expect(setup.conversations.get(KEY)).toMatchObject({
      stagedSwitch: null,
      agent: { provider: 'codex' },
    });
  });

  test('运行中提交的切换排到这一轮之后；失败时暂存还在，可以重试', async () => {
    const setup = createTestConversations();
    openLive(setup, agentOf(AGENT, { status: 'running' }));
    setup.conversations.stageSwitch(KEY, CODEX);
    setup.conversations.setDraft(KEY, { text: '换' });
    const failing = setup.conversations.send(KEY, { activeTurnBehavior: 'steer' });
    setup.peer.reply('agents.switchProvider', {
      error: { code: 'UNAVAILABLE', message: 'codex 没装' },
    });
    await expect(failing).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(setup.conversations.get(KEY)?.stagedSwitch).toEqual(CODEX);

    const queued = setup.conversations.send(KEY, { activeTurnBehavior: 'steer' });
    const request = setup.peer.reply('agents.switchProvider', {
      output: { deliveryStatus: 'queued', queuedMessageId: 'q-1' },
    });
    expect(request.input).toMatchObject({ activeTurnBehavior: 'queue' });
    await expect(queued).resolves.toBe('queued');
    expect(setup.conversations.get(KEY)?.stagedSwitch).toBeNull();
    expect(itemIds(setup)).toEqual(['seq:1']);
  });
});

describe('对话列表', () => {
  test('拿到整份之前 isLoaded 为假；之后推来的新增、变化、移除都反映出来，没变时是同一个对象', () => {
    const setup = createTestConversations();
    const lease = setup.conversations.list(hostId, { shouldIncludeArchived: false });
    const changes = vi.fn<() => void>();
    lease.subscribe(changes);
    expect(lease.current()).toEqual({ isLoaded: false, agents: [] });

    openList(setup, [agentOf(AGENT)]);
    const loaded = lease.current();
    expect(loaded.isLoaded).toBe(true);
    expect(loaded.agents.map((agent) => agent.id)).toEqual([AGENT]);
    expect(lease.current()).toBe(loaded);

    const other = agentIdOf(2);
    setup.peer.event('agents.list', {
      data: { kind: 'upsert', agent: agentOf(other, { title: '新的' }) },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    setup.peer.event('agents.list', {
      data: { kind: 'remove', agentId: AGENT },
      epoch: 'boot-1',
      prevSeq: 2,
      seq: 3,
    });
    expect(lease.current().agents.map((agent) => agent.title)).toEqual(['新的']);
    expect(changes).toHaveBeenCalledTimes(3);
  });

  test('不带归档的列表跟对话共用一条订阅；带归档的另开一条，也是共用；最后一个放手才撤', () => {
    const setup = createTestConversations();
    const conversation = setup.conversations.acquire(KEY, { isFull: false });
    const plain = setup.conversations.list(hostId, { shouldIncludeArchived: false });
    const archivedA = setup.conversations.list(hostId, { shouldIncludeArchived: true });
    const archivedB = setup.conversations.list(hostId, { shouldIncludeArchived: true });
    const lists = setup.peer.subscriptions('agents.list').map((frame) => frame.args);
    expect(lists).toEqual([{}, { filter: { includeArchived: true } }]);

    archivedA.release();
    archivedA.release();
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(2);
    archivedB.release();
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(1);
    conversation.release();
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(1);
    plain.release();
    expect(setup.peer.subscriptions('agents.list')).toHaveLength(0);
  });

  test('带归档的列表不改各个对话：归档的对话照旧按 id 查', async () => {
    const setup = createTestConversations();
    const archived = setup.conversations.list(hostId, { shouldIncludeArchived: true });
    const lease = setup.conversations.acquire(KEY, { isFull: false });
    const archivedAgent = agentOf(AGENT, { archivedAt: '2026-12-05T00:00:00.000Z' });
    setup.peer.open('agents.list', { data: { items: [] }, epoch: 'boot-1', seq: 1 });
    expect(setup.peer.requests('agents.get')).toHaveLength(1);
    setup.peer.reply('agents.get', { output: archivedAgent });
    await settle();
    expect(setup.conversations.get(KEY)?.agent?.archivedAt).not.toBeNull();
    archived.release();
    lease.release();
  });
});
