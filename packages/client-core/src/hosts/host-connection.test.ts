import {
  defineRpc,
  defineService,
  defineTopic,
  emptySchema,
  hostContract,
  hostIdSchema,
  PROTOCOL_RANGE,
  wireName,
  type Cursor,
  type RemoteError,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { reconnectDelay } from './backoff.ts';
import { createTestHosts, settle, TEST_ENDPOINT, TEST_HOST_ID, TEST_IDENTITY } from './testing.ts';

const hostId = TEST_HOST_ID;
const { address } = TEST_ENDPOINT;

const NOTES_SERVICE = 'alice.notes/notes';
const NOTE = 'note-1';
const SOURCE_EPOCH = 'timeline-1';
const NOTE_TEXT = '便签';
const entrySchema = z.object({ seq: z.number().int(), text: z.string() });
const noteRef = { noteId: z.string() };
const noteStateSchema = z.object({ isDone: z.boolean() });

/** 测连接层借用的服务：普通方法、空入参的方法、来源编号的条目流、host 编号的整份状态各有一样。 */
const notesContract = defineService(NOTES_SERVICE, {
  version: '1.0',
  methods: {
    get: defineRpc({
      input: z.object(noteRef),
      output: z.object({ id: z.string(), text: z.string() }),
      risk: 'read',
      describe: '取一条便签',
    }),
    cancel: defineRpc({
      input: z.object(noteRef),
      output: emptySchema,
      risk: 'safe',
      describe: '停下这条便签正在做的事',
    }),
    count: defineRpc({
      input: emptySchema,
      output: z.object({ count: z.number().int() }),
      risk: 'read',
      describe: '数一数有几条便签',
    }),
  },
  topics: {
    timeline: defineTopic({
      args: z.object(noteRef),
      snapshot: z.object({ items: z.array(entrySchema) }),
      event: z.object({ kind: z.literal('item'), item: entrySchema }),
      sequence: 'source',
      describe: '便签的条目流：开场是最后一页或游标之后缺的那段，之后推新增和原地更新',
    }),
    state: defineTopic({
      args: z.object(noteRef),
      snapshot: noteStateSchema,
      event: noteStateSchema,
      sequence: 'host',
      describe: '便签的状态；每次变化推一份新的整份',
    }),
  },
});
const TIMELINE = wireName(notesContract, 'timeline');
const STATE = wireName(notesContract, 'state');
const GET = wireName(notesContract, 'get');
const CANCEL = wireName(notesContract, 'cancel');
const COUNT = wireName(notesContract, 'count');
const NOTE_STATE = { isDone: false };

const ignore = () => undefined;

function entryOf(seq: number, text: string) {
  return { seq, text };
}

function pageOf(entries: readonly ReturnType<typeof entryOf>[]) {
  return { items: [...entries] };
}

function cursorOf(seq: number): Cursor {
  return { epoch: SOURCE_EPOCH, seq };
}

function noteOf() {
  return { id: NOTE, text: NOTE_TEXT };
}

function watchTimeline(hosts: ReturnType<typeof createTestHosts>['hosts']) {
  const seen = {
    openings: [] as { mode: string; seqs: number[] }[],
    events: [] as number[],
    closed: [] as (RemoteError | undefined)[],
  };
  const handle = hosts.proxy(notesContract).watch(
    'timeline',
    { hostId, noteId: NOTE },
    {
      onOpening: ({ mode, data }) =>
        seen.openings.push({ mode, seqs: data.items.map((item) => item.seq) }),
      onEvent: (event) => {
        if (event.kind === 'item') {
          seen.events.push(event.item.seq);
        }
      },
      onClosed: (error) => seen.closed.push(error),
    },
  );
  return { seen, handle };
}

describe('握手', () => {
  test('连上后先发 hello，收到 welcome 变成在线，认下 host 报的 id，带 hostEpoch 和各服务的可用状态', async () => {
    const { hosts, peer } = createTestHosts();
    expect(hosts.byAddress(address)).toMatchObject({ state: 'connecting', hostId: null });
    expect(hosts.get(hostId)).toBeUndefined();
    const online = hosts.whenOnline(address);
    peer.socket().open();
    expect(peer.socket().received[0]).toEqual({
      t: 'hello',
      protocol: PROTOCOL_RANGE,
      features: [],
      credential: TEST_ENDPOINT.credential,
      clientId: TEST_IDENTITY.clientId,
      client: { kind: TEST_IDENTITY.kind, version: TEST_IDENTITY.version },
    });
    peer.accept({
      hostEpoch: 'boot-7',
      services: { [NOTES_SERVICE]: { state: 'starting' } },
    });
    await expect(online).resolves.toBe(hostId);
    await expect(hosts.whenOnline(address)).resolves.toBe(hostId);
    expect(hosts.get(hostId)).toMatchObject({
      address,
      state: 'online',
      hostEpoch: 'boot-7',
      services: { [NOTES_SERVICE]: { state: 'starting' } },
    });
    expect(hosts.list()).toHaveLength(1);
  });

  test('窗口连本机 host 的 hello 带 windowId，welcome 里这个窗口的界面插件版本组记下来（需求 0265）', () => {
    const windowId = 'window-1';
    const { hosts, peer } = createTestHosts({
      endpoint: { ...TEST_ENDPOINT, isLocal: true },
      localWindowId: windowId,
    });
    peer.socket().open();
    expect(peer.socket().received[0]).toMatchObject({ t: 'hello', windowId });
    const uiGroup = { groupId: 'group-1', plugins: [], requiredRoles: [], reloadsLeft: 2 };
    peer.accept({ uiGroup });
    expect(hosts.get(hostId)?.uiGroup).toEqual(uiGroup);
  });

  test('连远端 host 的 hello 不带 windowId（一审 M2）；host 没发版本组时是 null', () => {
    const { hosts, peer } = createTestHosts({ localWindowId: 'window-1' });
    peer.socket().open();
    expect(peer.socket().received[0]).not.toHaveProperty('windowId');
    peer.accept();
    expect(hosts.get(hostId)?.uiGroup).toBeNull();
  });

  test('host.status 推来的变化更新服务的可用状态', () => {
    const { hosts, peer } = createTestHosts();
    peer.accept({ services: { [NOTES_SERVICE]: { state: 'starting' } } });
    peer.event('openatelier.shell/host.status', {
      data: { services: { [NOTES_SERVICE]: { state: 'online' } } },
      epoch: 'boot-1',
      prevSeq: 0,
      seq: 1,
    });
    expect(hosts.get(hostId)?.services).toEqual({ [NOTES_SERVICE]: { state: 'online' } });
  });

  test('hello 被拒：状态是 rejected、写明原因，关掉传输，不再重连', async () => {
    const { hosts, peer, scheduler } = createTestHosts();
    const online = hosts.whenOnline(address);
    peer.socket().open();
    const host = { protocol: { min: 2, max: 2 }, version: '0.1.0-beta' };
    peer.socket().push({ t: 'hello.rejected', reason: 'bad-credential', host });
    expect(hosts.byAddress(address)).toMatchObject({
      state: 'rejected',
      rejection: { reason: 'bad-credential', host },
    });
    await expect(online).rejects.toThrow('bad-credential');
    expect(peer.socket().isClosedByClient()).toBe(true);
    scheduler.advance(60_000);
    hosts.retryNow(address);
    expect(peer.sockets).toHaveLength(1);
  });

  test('认过 id 以后这个地址上换了一台 host：这次连接不用、断开按退避再试，不改认新的 id', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    peer.socket().drop();
    scheduler.advance(1500);
    peer.socket().open();
    peer.socket().push({
      t: 'welcome',
      protocol: PROTOCOL_RANGE.max,
      features: [],
      hostId: hostIdSchema.parse('other-host'),
      hostEpoch: 'boot-2',
      hostVersion: '1',
      dataDirectory: '/tmp/openatelier-test-home',
      hostName: 'Test Mac',
      role: 'shell',
      services: {},
      plugins: [],
      pluginApi: PLUGIN_API_LEVELS,
      safeMode: false,
    });
    expect(hosts.byAddress(address)).toMatchObject({ hostId, state: 'offline' });
    expect(hosts.get(hostIdSchema.parse('other-host'))).toBeUndefined();
    expect(peer.socket().isClosedByClient()).toBe(true);
    scheduler.advance(3000);
    peer.accept();
    expect(hosts.get(hostId)?.state).toBe('online');
  });

  test('收到解析不出来的帧就断开重连', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    peer.socket().pushText('不是 JSON');
    expect(hosts.get(hostId)?.state).toBe('offline');
    expect(peer.socket().isClosedByClient()).toBe(true);
    scheduler.advance(1500);
    expect(peer.sockets).toHaveLength(2);
  });

  test('撤掉登记就断开，不再重连；同一个地址不能登记两次', async () => {
    const { hosts, peer, scheduler } = createTestHosts();
    const otherAddress = 'ws://host-b.test/ws';
    const remove = hosts.add({ ...TEST_ENDPOINT, address: otherAddress });
    expect(() => hosts.add(TEST_ENDPOINT)).toThrow('已经登记过了');
    expect(hosts.byAddress(otherAddress)?.state).toBe('connecting');
    const online = hosts.whenOnline(otherAddress);
    await remove();
    await expect(online).rejects.toThrow('没有登记');
    await expect(hosts.whenOnline('ws://nowhere.test')).rejects.toThrow('没有登记');
    expect(hosts.byAddress(otherAddress)).toBeUndefined();
    const otherSocket = peer.sockets.find((socket) => socket.address === otherAddress);
    expect(otherSocket?.isClosedByClient()).toBe(true);
    scheduler.advance(60_000);
    expect(peer.sockets.filter((socket) => socket.address === otherAddress)).toHaveLength(1);
  });
});

describe('断线重连', () => {
  test('退避照内部引擎：1.5 秒起每次翻倍，最多 30 秒，不加抖动', () => {
    const delays = [0, 1, 2, 3, 4, 5, 9].map((attempt) => reconnectDelay(attempt));
    expect(delays).toEqual([1500, 3000, 6000, 12_000, 24_000, 30_000, 30_000]);
  });

  test('断开后按退避重连（假时钟）；连上一次就从头算起', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    peer.socket().drop();
    expect(hosts.get(hostId)?.state).toBe('offline');
    scheduler.advance(1499);
    expect(peer.sockets).toHaveLength(1);
    scheduler.advance(1);
    expect(peer.sockets).toHaveLength(2);
    expect(hosts.get(hostId)?.state).toBe('connecting');
    peer.socket().drop();
    scheduler.advance(2999);
    expect(peer.sockets).toHaveLength(2);
    scheduler.advance(1);
    expect(peer.sockets).toHaveLength(3);
    peer.accept();
    peer.socket().drop();
    scheduler.advance(1500);
    expect(peer.sockets).toHaveLength(4);
  });

  test('等着重连时给出下一次重试的时刻；在连、在线时为 null', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    expect(hosts.byAddress(address)?.nextRetryAt).toBeNull();
    peer.accept();
    scheduler.advance(500);
    peer.socket().drop();
    expect(hosts.get(hostId)).toMatchObject({ state: 'offline', nextRetryAt: 2000 });
    scheduler.advance(1500);
    expect(hosts.get(hostId)).toMatchObject({ state: 'connecting', nextRetryAt: null });
    peer.socket().drop();
    expect(hosts.get(hostId)?.nextRetryAt).toBe(5000);
  });

  test('立即重试：等着重连的马上开传输，不等退避，退避档位照旧往后排；在线、在连、没登记时什么都不做', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    hosts.retryNow(address);
    expect(peer.sockets).toHaveLength(1);
    peer.socket().drop();
    hosts.retryNow(address);
    expect(peer.sockets).toHaveLength(2);
    expect(hosts.get(hostId)).toMatchObject({ state: 'connecting', nextRetryAt: null });
    hosts.retryNow(address);
    expect(peer.sockets).toHaveLength(2);
    scheduler.advance(1500);
    expect(peer.sockets).toHaveLength(2);
    // 退避没被打回最短：第二次断开等 3 秒，不是 1.5 秒
    peer.socket().drop();
    expect(hosts.get(hostId)?.nextRetryAt).toBe(1500 + 3000);
    hosts.retryNow('ws://nowhere');
    expect(peer.sockets).toHaveLength(2);
  });

  test('开传输后 15 秒还没收到 welcome 就断开重连；连上了不会被这个计时断开', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.socket().open();
    scheduler.advance(14_999);
    expect(hosts.byAddress(address)?.state).toBe('connecting');
    scheduler.advance(1);
    expect(hosts.byAddress(address)?.state).toBe('offline');
    expect(peer.socket().isClosedByClient()).toBe(true);
    scheduler.advance(1500);
    peer.accept();
    scheduler.advance(15_000);
    expect(hosts.get(hostId)?.state).toBe('online');
  });

  test('心跳照内部引擎：10 秒发一次 ping、等 15 秒，pong 回来 10 秒后再查；连着两次什么都没收到才断开', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    const pings = () => peer.socket().received.filter((frame) => frame.t === 'ping');
    scheduler.advance(9_999);
    expect(pings()).toHaveLength(0);
    scheduler.advance(1);
    expect(pings()).toHaveLength(1);
    peer.socket().push({ t: 'pong', at: 1 });
    scheduler.advance(10_000);
    expect(pings()).toHaveLength(2);
    scheduler.advance(15_000);
    scheduler.advance(10_000);
    expect(pings()).toHaveLength(3);
    expect(hosts.get(hostId)?.state).toBe('online');
    scheduler.advance(15_000);
    expect(hosts.get(hostId)?.state).toBe('offline');
    expect(peer.socket().isClosedByClient()).toBe(true);
  });

  test('等 pong 时收到别的帧也算活着；任何一帧都把连续失败清零', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    scheduler.advance(10_000);
    scheduler.advance(15_000);
    scheduler.advance(10_000);
    peer.event('openatelier.shell/host.status', {
      data: { services: {} },
      epoch: 'boot-1',
      prevSeq: 0,
      seq: 1,
    });
    scheduler.advance(15_000);
    scheduler.advance(10_000);
    scheduler.advance(15_000);
    expect(hosts.get(hostId)?.state).toBe('online');
    scheduler.advance(10_000);
    scheduler.advance(15_000);
    expect(hosts.get(hostId)?.state).toBe('offline');
  });
});

describe('本机 host 和常用代理', () => {
  test('登记时标了 isLocal 的就是本机 host；没标的都不是', async () => {
    const { hosts, peer } = createTestHosts();
    peer.accept();
    expect(hosts.local()).toBeUndefined();
    expect(hosts.byAddress(address)?.isLocal).toBe(false);
    hosts.add({ address: 'ws://local/ws', credential: 'c', isLocal: true });
    expect(hosts.local()).toMatchObject({ address: 'ws://local/ws', isLocal: true });
  });

  test('装上 ctx.hosts 时顺带提供 ctx.fs 代理', async () => {
    const { root, peer } = createTestHosts();
    peer.accept();
    const stat = root.fs.call('stat', { hostId, path: '/tmp/project' });
    expect(peer.requests('fs.stat')[0]?.input).toEqual({ path: '/tmp/project' });
    peer.reply('fs.stat', {
      output: { name: 'project', path: '/tmp/project', kind: 'dir', hidden: false, readable: true },
    });
    await expect(stat).resolves.toMatchObject({ kind: 'dir' });
  });
});

describe('请求', () => {
  test('断开等重连时直接回 UNAVAILABLE，不发出去；还没连上过的 host 也是', async () => {
    const { hosts, peer } = createTestHosts();
    const notes = hosts.proxy(notesContract);
    await expect(notes.call('get', { hostId, noteId: NOTE })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    peer.accept();
    peer.socket().drop();
    await expect(notes.call('get', { hostId, noteId: NOTE })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(peer.sockets[0]?.received.filter((frame) => frame.t === 'req')).toEqual([]);
  });

  test('在连时排着，连上就发；这次没连上（含 15 秒连接超时）回 UNAVAILABLE', async () => {
    const { hosts, peer, scheduler } = createTestHosts();
    peer.accept();
    peer.socket().drop();
    scheduler.advance(1500);
    const notes = hosts.proxy(notesContract);
    const queued = notes.call('get', { hostId, noteId: NOTE });
    expect(peer.requests()).toEqual([]);
    peer.accept();
    expect(peer.requests(GET)).toHaveLength(1);
    peer.reply(GET, { output: noteOf() });
    await expect(queued).resolves.toMatchObject({ id: NOTE });

    peer.socket().drop();
    scheduler.advance(1500);
    const failed = notes.call('get', { hostId, noteId: NOTE });
    peer.socket().drop();
    await expect(failed).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  test('发出后断线回 UNKNOWN_OUTCOME', async () => {
    const { hosts, peer } = createTestHosts();
    peer.accept();
    const pending = hosts.proxy(notesContract).call('cancel', { hostId, noteId: NOTE });
    expect(peer.requests(CANCEL)).toHaveLength(1);
    peer.socket().drop();
    await expect(pending).rejects.toMatchObject({ code: 'UNKNOWN_OUTCOME' });
  });

  test('host 回的错误变回 RemoteError，出参按声明校验', async () => {
    const { hosts, peer } = createTestHosts();
    peer.accept();
    const notes = hosts.proxy(notesContract);
    const missing = notes.call('get', { hostId, noteId: NOTE });
    peer.reply(GET, { error: { code: 'NOT_FOUND', message: '没有', details: { id: 1 } } });
    await expect(missing).rejects.toMatchObject({ code: 'NOT_FOUND', details: { id: 1 } });

    const found = notes.call('get', { hostId, noteId: NOTE });
    peer.reply(GET, { output: noteOf() });
    await expect(found).resolves.toMatchObject({ id: NOTE, text: NOTE_TEXT });

    const broken = notes.call('get', { hostId, noteId: NOTE });
    peer.reply(GET, { output: { id: 'no-text' } });
    await expect(broken).rejects.toMatchObject({ code: 'INTERNAL' });
  });
});

describe('调用代理', () => {
  test('类型来自契约：方法名、话题名、入参（多一个 hostId）写错编译不过', async () => {
    const { hosts, peer } = createTestHosts();
    peer.accept();
    const notes = hosts.proxy(notesContract);
    // @ts-expect-error 契约里没有这个方法
    await expect(notes.call('nope', { hostId })).rejects.toThrow('不在契约里');
    // @ts-expect-error 少了 hostId
    await expect(notes.call('get', { noteId: NOTE })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(() =>
      // @ts-expect-error 契约里没有这个话题
      notes.watch('nope', { hostId }, { onOpening: ignore, onEvent: ignore }),
    ).toThrow('不在契约里');
    expect(peer.requests()).toEqual([]);
  });

  test('入参是空对象的方法和话题只要 hostId', () => {
    const { hosts, peer } = createTestHosts();
    peer.accept();
    void hosts.proxy(notesContract).call('count', { hostId });
    expect(peer.requests(COUNT)[0]?.input).toEqual({});
    hosts.proxy(hostContract).watch('status', { hostId }, { onOpening: ignore, onEvent: ignore });
    expect(peer.subscriptions('openatelier.shell/host.status')).toHaveLength(2);
  });
});

describe('持久订阅', () => {
  test('断线重连后带游标重订，订阅方只看到开场（补缺）和增量', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    const { seen, handle } = watchTimeline(hosts);
    peer.accept();
    expect(peer.subscriptions(TIMELINE)[0]).toMatchObject({ args: { noteId: NOTE } });
    expect(peer.subscriptions(TIMELINE)[0]).not.toHaveProperty('cursor');
    peer.open(TIMELINE, {
      data: pageOf([entryOf(1, '你好')]),
      epoch: SOURCE_EPOCH,
      seq: 1,
    });
    peer.event(TIMELINE, {
      data: { kind: 'item', item: entryOf(2, '在') },
      epoch: SOURCE_EPOCH,
      prevSeq: 1,
      seq: 2,
    });
    expect(handle.cursor()).toEqual(cursorOf(2));

    peer.socket().drop();
    scheduler.advance(1500);
    peer.accept();
    expect(peer.subscriptions(TIMELINE)[0]?.cursor).toEqual(cursorOf(2));
    peer.open(TIMELINE, {
      data: pageOf([entryOf(3, '续上了')]),
      epoch: SOURCE_EPOCH,
      seq: 3,
      mode: 'changes',
    });
    expect(seen.openings).toEqual([
      { mode: 'snapshot', seqs: [1] },
      { mode: 'changes', seqs: [3] },
    ]);
    expect(seen.events).toEqual([2]);
  });

  test('sub.reset 时退掉旧的，带自己的游标重订；旧 id 上还在路上的推送不理', () => {
    const { hosts, peer } = createTestHosts();
    const { seen } = watchTimeline(hosts);
    peer.accept();
    const first = peer.open(TIMELINE, { data: pageOf([]), epoch: SOURCE_EPOCH, seq: 4 });
    peer.socket().push({ t: 'sub.reset', id: first.id, reason: 'epoch-changed' });
    expect(peer.socket().received).toContainEqual({ t: 'unsub', id: first.id });
    const second = peer.subscriptions(TIMELINE);
    expect(second).toHaveLength(1);
    expect(second[0]?.cursor).toEqual(cursorOf(4));
    peer.socket().push({
      t: 'sub.event',
      id: first.id,
      epoch: SOURCE_EPOCH,
      prevSeq: 4,
      seq: 5,
      data: { kind: 'item', item: entryOf(5, '旧的') },
    });
    expect(seen.events).toEqual([]);
  });

  test('照内部引擎判序号：seq 不比手里新的丢掉；prevSeq 不大于手里的照收；prevSeq 更大（缺了）带游标重订', () => {
    const { hosts, peer } = createTestHosts();
    const { seen } = watchTimeline(hosts);
    peer.accept();
    const first = peer.open(TIMELINE, { data: pageOf([]), epoch: SOURCE_EPOCH, seq: 2 });
    peer.event(TIMELINE, {
      data: { kind: 'item', item: entryOf(2, '重复') },
      epoch: SOURCE_EPOCH,
      prevSeq: 1,
      seq: 2,
    });
    peer.event(TIMELINE, {
      data: { kind: 'item', item: entryOf(3, '接得上') },
      epoch: SOURCE_EPOCH,
      prevSeq: 1,
      seq: 3,
    });
    expect(seen.events).toEqual([3]);
    expect(peer.subscriptions(TIMELINE)[0]?.id).toBe(first.id);
    peer.event(TIMELINE, {
      data: { kind: 'item', item: entryOf(6, '跳号') },
      epoch: SOURCE_EPOCH,
      prevSeq: 5,
      seq: 6,
    });
    expect(seen.events).toEqual([3]);
    const resubscribed = peer.subscriptions(TIMELINE);
    expect(resubscribed.map((frame) => frame.id)).not.toContain(first.id);
    expect(resubscribed[0]?.cursor).toEqual(cursorOf(3));
  });

  test('原地刷新（prevSeq 等于 seq）：位置跟手里的一样照收、游标不动；比手里旧的丢掉；比手里新的是缺了，带游标重订', () => {
    const { hosts, peer } = createTestHosts();
    const { seen } = watchTimeline(hosts);
    peer.accept();
    const first = peer.open(TIMELINE, { data: pageOf([]), epoch: SOURCE_EPOCH, seq: 3 });
    const refreshAt = (seq: number) =>
      peer.event(TIMELINE, {
        data: { kind: 'item', item: entryOf(seq, '补上了统计') },
        epoch: SOURCE_EPOCH,
        prevSeq: seq,
        seq,
      });
    refreshAt(3);
    refreshAt(3);
    refreshAt(2);
    expect(seen.events).toEqual([3, 3]);
    peer.event(TIMELINE, {
      data: { kind: 'item', item: entryOf(4, '接着来') },
      epoch: SOURCE_EPOCH,
      prevSeq: 3,
      seq: 4,
    });
    expect(seen.events).toEqual([3, 3, 4]);
    expect(peer.subscriptions(TIMELINE)[0]?.id).toBe(first.id);
    refreshAt(6);
    expect(seen.events).toEqual([3, 3, 4]);
    expect(peer.subscriptions(TIMELINE)[0]?.cursor).toEqual(cursorOf(4));
  });

  test('还没连上过的 host 上的订阅先挂着，报这个 hostId 的连接连上后接上去', () => {
    const { hosts, peer } = createTestHosts();
    const handle = hosts
      .proxy(notesContract)
      .watch(
        'state',
        { hostId: hostIdSchema.parse('host-a'), noteId: NOTE, resumeFrom: cursorOf(4) },
        { onOpening: ignore, onEvent: ignore },
      );
    expect(handle.cursor()).toEqual(cursorOf(4));
    const stranger = hosts
      .proxy(notesContract)
      .watch(
        'state',
        { hostId: hostIdSchema.parse('nowhere'), noteId: NOTE },
        { onOpening: ignore, onEvent: ignore },
      );
    stranger.close();
    peer.accept();
    expect(peer.subscriptions(STATE)).toHaveLength(1);
    handle.close();
    expect(peer.subscriptions(STATE)).toEqual([]);
  });

  test('来源换了 epoch 的增量也当作接不上，带游标重订', () => {
    const { hosts, peer } = createTestHosts();
    watchTimeline(hosts);
    peer.accept();
    const first = peer.open(TIMELINE, { data: pageOf([]), epoch: SOURCE_EPOCH, seq: 2 });
    peer.event(TIMELINE, {
      data: { kind: 'item', item: entryOf(1, '新的') },
      epoch: 'timeline-2',
      prevSeq: 0,
      seq: 1,
    });
    expect(peer.socket().received).toContainEqual({ t: 'unsub', id: first.id });
  });

  test('hostEpoch 变了：序号由 host 编的话题扔掉游标要整份，条目流照样带游标', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    watchTimeline(hosts);
    hosts
      .proxy(notesContract)
      .watch('state', { hostId, noteId: NOTE }, { onOpening: ignore, onEvent: ignore });
    peer.accept({ hostEpoch: 'boot-1' });
    peer.open(TIMELINE, { data: pageOf([]), epoch: SOURCE_EPOCH, seq: 3 });
    peer.open(STATE, { data: NOTE_STATE, epoch: 'boot-1', seq: 9 });

    peer.socket().drop();
    scheduler.advance(1500);
    peer.accept({ hostEpoch: 'boot-1' });
    expect(peer.subscriptions(STATE)[0]?.cursor).toEqual({ epoch: 'boot-1', seq: 9 });
    peer.open(STATE, { data: NOTE_STATE, epoch: 'boot-1', seq: 9 });

    peer.socket().drop();
    scheduler.advance(1500);
    peer.accept({ hostEpoch: 'boot-2' });
    expect(peer.subscriptions(STATE)[0]).not.toHaveProperty('cursor');
    expect(peer.subscriptions('openatelier.shell/host.status')[0]).not.toHaveProperty('cursor');
    expect(peer.subscriptions(TIMELINE)[0]?.cursor).toEqual(cursorOf(3));
  });

  test('服务不可用时先不订；host 因为不可用关掉订阅后，服务恢复了自己重订', () => {
    const { hosts, peer } = createTestHosts();
    watchTimeline(hosts);
    peer.accept({ services: { [NOTES_SERVICE]: { state: 'starting' } } });
    expect(peer.subscriptions(TIMELINE)).toEqual([]);
    peer.event('openatelier.shell/host.status', {
      data: { services: { [NOTES_SERVICE]: { state: 'online' } } },
      epoch: 'boot-1',
      prevSeq: 0,
      seq: 1,
    });
    const first = peer.subscriptions(TIMELINE)[0];
    expect(first).toBeDefined();

    peer.socket().push({
      t: 'sub.closed',
      id: first?.id ?? '',
      error: { code: 'UNAVAILABLE', message: '崩了' },
    });
    expect(peer.subscriptions(TIMELINE)).toHaveLength(1);
    peer.event('openatelier.shell/host.status', {
      data: {
        services: {
          [NOTES_SERVICE]: { state: 'offline', reason: { 'zh-CN': '停了', en: 'Stopped' } },
        },
      },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    const reopened = () =>
      peer
        .socket()
        .received.filter(
          (frame): frame is Extract<typeof frame, { t: 'sub' }> =>
            frame.t === 'sub' && frame.topic === TIMELINE,
        );
    expect(reopened()).toHaveLength(2);
    peer.socket().push({
      t: 'sub.closed',
      id: reopened()[1]?.id ?? '',
      error: { code: 'UNAVAILABLE', message: '崩了' },
    });
    peer.event('openatelier.shell/host.status', {
      data: { services: { [NOTES_SERVICE]: { state: 'online' } } },
      epoch: 'boot-1',
      prevSeq: 2,
      seq: 3,
    });
    expect(reopened()).toHaveLength(3);
  });

  test('host 拒了订阅：告诉订阅方，下一次重连时再订', () => {
    const { hosts, peer, scheduler } = createTestHosts();
    const { seen } = watchTimeline(hosts);
    peer.accept();
    const first = peer.subscriptions(TIMELINE)[0];
    peer.socket().push({
      t: 'sub.closed',
      id: first?.id ?? '',
      error: { code: 'NOT_FOUND', message: '没有' },
    });
    expect(seen.closed[0]).toMatchObject({ code: 'NOT_FOUND' });
    expect(peer.subscriptions(TIMELINE)).toEqual([]);
    peer.socket().drop();
    scheduler.advance(1500);
    peer.accept();
    expect(peer.subscriptions(TIMELINE)).toHaveLength(1);
  });

  test('推来的数据不合声明：退订、告诉订阅方是 host 出错', () => {
    const { hosts, peer } = createTestHosts();
    const { seen } = watchTimeline(hosts);
    peer.accept();
    const first = peer.open(TIMELINE, { data: { nope: true }, epoch: SOURCE_EPOCH, seq: 1 });
    expect(seen.closed[0]).toMatchObject({ code: 'INTERNAL' });
    expect(peer.socket().received).toContainEqual({ t: 'unsub', id: first.id });
    peer.socket().drop();
  });

  test('退订后不再收到推送，在线时发 unsub', async () => {
    const { hosts, peer } = createTestHosts();
    const onOpening = vi.fn<() => void>();
    const handle = hosts
      .proxy(notesContract)
      .watch('state', { hostId, noteId: NOTE }, { onOpening, onEvent: ignore });
    peer.accept();
    const frame = peer.subscriptions(STATE)[0];
    handle.close();
    handle.close();
    expect(peer.socket().received.filter((sent) => sent.t === 'unsub')).toEqual([
      { t: 'unsub', id: frame?.id },
    ]);
    await settle();
    expect(onOpening).not.toHaveBeenCalled();
  });
});
