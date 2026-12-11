import { readFile } from 'node:fs/promises';
import {
  connectProtocolClient,
  frameOf,
  startRelay,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { PROTOCOL_RANGE, type Cursor, type HostFrame } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import {
  exampleContract,
  exampleControlContract,
  SECRET_FAILURE_TEXT,
} from './testing/example-services.ts';
import {
  startExampleHostInProcess,
  startExampleHostProcess,
  type ExampleHost,
} from './testing/example-hosts.ts';
import { call, nextId, openClient } from './testing/protocol-session.ts';

type SubscriptionReply = Extract<HostFrame, { t: 'sub.open' | 'sub.closed' }>;
type SubscriptionEvent = Extract<HostFrame, { t: 'sub.event' }>;

// 起真实进程要几百毫秒，机器忙时更久
const HOST_START_TIMEOUT_MS = 30_000;
// 等的是状态：host 把六十几条 1 MiB 的增量逐条校验、序列化，空闲时几百毫秒，机器忙时几秒
const FLOOD_WAIT = { timeout: 15_000 };

async function callOk(client: ProtocolClient, method: string, input: unknown): Promise<unknown> {
  const response = await call(client, method, input);
  if (!response.result.ok) {
    throw new Error(`${method} 失败：${JSON.stringify(response.result.error)}`);
  }
  return response.result.output;
}

async function subscribe(
  client: ProtocolClient,
  request: { topic: string; args?: unknown; cursor?: Cursor; id?: string },
): Promise<SubscriptionReply> {
  const id = request.id ?? nextId('sub');
  client.send({
    t: 'sub',
    id,
    topic: request.topic,
    args: request.args ?? {},
    cursor: request.cursor,
  });
  return client.next(
    (frame): frame is SubscriptionReply =>
      (frame.t === 'sub.open' || frame.t === 'sub.closed') && frame.id === id,
  );
}

async function openSubscription(
  client: ProtocolClient,
  request: { topic: string; args?: unknown; cursor?: Cursor; id?: string },
): Promise<Extract<HostFrame, { t: 'sub.open' }>> {
  const reply = await subscribe(client, request);
  if (reply.t !== 'sub.open') {
    throw new Error(`订阅 ${request.topic} 被关：${JSON.stringify(reply.error)}`);
  }
  return reply;
}

function nextEvent(client: ProtocolClient, id: string): Promise<SubscriptionEvent> {
  return client.next(frameOf('sub.event', id));
}

async function stats(client: ProtocolClient, tag: string) {
  const output = await callOk(client, 'exampleControl.stats', { tag });
  return exampleControlContract.methods.stats.output.parse(output);
}

const HOSTS: readonly [string, () => Promise<ExampleHost>][] = [
  ['真实进程', startExampleHostProcess],
  ['进程内', () => startExampleHostInProcess()],
];

describe.each(HOSTS)('host 协议（%s）', (_label, startHost) => {
  let host: ExampleHost;

  beforeAll(async () => {
    host = await startHost();
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    await host.stop();
  });

  describe('握手', () => {
    test('凭据对、协议范围有交集时回 welcome：选的协议号、host 的身份、角色和各服务的状态', async () => {
      const { client, welcome } = await openClient(host);
      expect(welcome).toMatchObject({
        protocol: PROTOCOL_RANGE.max,
        features: [],
        hostId: host.hostId,
        hostVersion: expect.any(String),
        role: 'window',
        services: {
          'openatelier.shell/host': { state: 'online', version: '1.0' },
          example: { state: 'online' },
          exampleControl: { state: 'online' },
        },
      });
      expect(welcome.hostEpoch).not.toBe('');
      client.close();
    });

    test('凭据不对时回 hello.rejected { bad-credential }，带上 host 的协议范围和版本，然后断开', async () => {
      const client = await connectProtocolClient(host.url);
      const reply = await client.hello('not-the-credential');
      expect(reply).toEqual({
        t: 'hello.rejected',
        reason: 'bad-credential',
        host: { protocol: PROTOCOL_RANGE, version: expect.any(String) },
      });
      expect((await client.closed).code).toBe(4401);
    });

    test.each([
      ['协议范围不交', { min: PROTOCOL_RANGE.max + 1, max: PROTOCOL_RANGE.max + 2 }],
      ['协议 1 的客户端发来的数字', 1],
    ])(
      '%s：回 hello.rejected { protocol-mismatch }，带上 host 的范围和版本，然后断开',
      async (_name, protocol) => {
        const client = await connectProtocolClient(host.url);
        const reply = await client.hello(host.credential, protocol);
        expect(reply).toEqual({
          t: 'hello.rejected',
          reason: 'protocol-mismatch',
          host: { protocol: PROTOCOL_RANGE, version: expect.any(String) },
        });
        expect((await client.closed).code).toBe(4003);
      },
    );

    test('以后的协议 hello 长得不一样，也照样回 protocol-mismatch，不当坏帧断开', async () => {
      const future = await connectProtocolClient(host.url);
      future.send({ t: 'hello', protocol: { min: 3, max: 3 }, token: 'new-shape' });
      expect(await future.next(frameOf('hello.rejected'))).toMatchObject({
        reason: 'protocol-mismatch',
      });
      expect((await future.closed).code).toBe(4003);
    });

    test('hello 之前发别的帧、或者发的不是 JSON，直接断开', async () => {
      const first = await connectProtocolClient(host.url);
      first.send({ t: 'ping', at: 1 });
      expect((await first.closed).code).toBe(4002);
      const second = await connectProtocolClient(host.url);
      second.sendText('不是 JSON');
      expect((await second.closed).code).toBe(4002);
    });

    test('ping 回 pong，at 原样带回', async () => {
      const { client } = await openClient(host);
      client.send({ t: 'ping', at: 1234 });
      expect(await client.next(frameOf('pong'))).toEqual({ t: 'pong', at: 1234 });
      client.close();
    });
  });

  describe('方法调用', () => {
    test('交给实现，回它的出参', async () => {
      const { client } = await openClient(host);
      expect(await callOk(client, 'example.echo', { text: '你好' })).toEqual({ text: '你好' });
      client.close();
    });

    test('入参不合 schema 回 INVALID_INPUT，说明里写哪个字段', async () => {
      const { client } = await openClient(host);
      const response = await call(client, 'example.echo', { text: 1 });
      expect(response.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      expect(JSON.stringify(response.result)).toContain('text');
      client.close();
    });

    test('没有这个方法回 NOT_FOUND，原型上的名字也找不到', async () => {
      const { client } = await openClient(host);
      for (const method of ['example.nothing', 'nothing.echo', 'echo', 'example.toString']) {
        const response = await call(client, method, {});
        expect({ method, result: response.result }).toMatchObject({
          method,
          result: { ok: false, error: { code: 'NOT_FOUND' } },
        });
      }
      client.close();
    });

    test('实现抛 RemoteError 时原样回给客户端', async () => {
      const { client } = await openClient(host);
      const response = await call(client, 'example.fail', { how: 'remote-error' });
      expect(response.result).toEqual({
        ok: false,
        error: { code: 'CONFLICT', message: '示例冲突', details: { why: 'test' } },
      });
      client.close();
    });

    test('实现抛别的异常、出参不合 schema 时回 INTERNAL，异常文字不外送、记进日志', async () => {
      const { client } = await openClient(host);
      const thrown = await call(client, 'example.fail', { how: 'throw' });
      expect(thrown.result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
      expect(JSON.stringify(thrown)).not.toContain(SECRET_FAILURE_TEXT);
      const badOutput = await call(client, 'example.fail', { how: 'bad-output' });
      expect(badOutput.result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
      await expect.poll(async () => readFile(host.logFile, 'utf8')).toContain(SECRET_FAILURE_TEXT);
      client.close();
    });

    test('cancel：还没做完的照着停下回 CANCELED，只回一个 res；已经回过的、不认识的 id 不理，连接照常', async () => {
      const { client } = await openClient(host);
      const id = nextId('req');
      client.send({ t: 'req', id, method: 'example.wait', input: { tag: id } });
      client.send({ t: 'cancel', id });
      const response = await client.next(frameOf('res', id));
      expect(response.result).toMatchObject({ ok: false, error: { code: 'CANCELED' } });

      client.send({ t: 'cancel', id });
      client.send({ t: 'cancel', id: 'never-sent' });
      expect(await callOk(client, 'example.echo', { text: '还在' })).toEqual({ text: '还在' });
      const replies = client.frames.filter((frame) => frame.t === 'res' && frame.id === id);
      expect(replies).toHaveLength(1);
      expect(await stats(client, id)).toEqual({ live: 0, disposed: 1 });
      client.close();
    });

    test('断线时取消这条连接上还没回复的请求', async () => {
      const { client } = await openClient(host);
      const tag = nextId('wait');
      client.send({ t: 'req', id: nextId('req'), method: 'example.wait', input: { tag } });
      const { client: observer } = await openClient(host);
      await expect.poll(async () => stats(observer, tag)).toEqual({ live: 1, disposed: 0 });
      client.close();
      await expect.poll(async () => stats(observer, tag)).toEqual({ live: 0, disposed: 1 });
      observer.close();
    });

    test('握手之后的坏帧：认得出的请求回 INVALID_INPUT，认不出的忽略，连接照常', async () => {
      const { client } = await openClient(host);
      client.send({ t: 'req', id: 'broken-req' });
      const response = await client.next(frameOf('res', 'broken-req'));
      expect(response.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      client.send({ t: 'sub', id: 'broken-sub' });
      const closed = await client.next(frameOf('sub.closed', 'broken-sub'));
      expect(closed.error?.code).toBe('INVALID_INPUT');
      client.sendText('不是 JSON');
      client.send({ t: 'later.frame' });
      expect(await callOk(client, 'example.echo', { text: '还在' })).toEqual({ text: '还在' });
      client.close();
    });
  });

  describe('订阅', () => {
    test('没带游标：开场是整份，epoch 和 seq 是来源给的', async () => {
      const { client } = await openClient(host);
      await callOk(client, 'example.append', { text: 'a' });
      const open = await openSubscription(client, { topic: 'example.items' });
      expect(open.mode).toBe('snapshot');
      expect(open.data).toMatchObject({
        items: expect.arrayContaining([{ seq: open.seq, text: 'a' }]),
      });
      client.close();
    });

    test('开场之前推的事件按 seq 去重：只发比开场新的，prevSeq 接得上', async () => {
      const { client } = await openClient(host);
      const open = await openSubscription(client, {
        topic: 'example.items',
        args: { appendWhileOpening: 3 },
      });
      const opened = exampleContract.topics.items.snapshot.parse(open.data);
      expect(opened.items.slice(-3).map((item) => item.text)).toEqual([
        '取开场之前 0',
        '取开场之前 1',
        '取开场之前 2',
      ]);
      const afterOpening = await nextEvent(client, open.id);
      expect(afterOpening).toMatchObject({
        epoch: open.epoch,
        prevSeq: open.seq,
        seq: open.seq + 1,
        data: { text: '开场之后' },
      });
      await callOk(client, 'example.append', { text: '再加一条' });
      const next = await nextEvent(client, open.id);
      expect(next).toMatchObject({ prevSeq: open.seq + 1, seq: open.seq + 2 });
      const duplicates = client.frames.filter(
        (frame) => frame.t === 'sub.event' && frame.id === open.id && frame.seq <= open.seq,
      );
      expect(duplicates).toEqual([]);
      client.close();
    });

    test('带游标续订只补游标之后的；之后每条的 prevSeq 等于上一条的 seq', async () => {
      const { client } = await openClient(host);
      for (const text of ['b', 'c', 'd']) {
        await callOk(client, 'example.append', { text });
      }
      const first = await openSubscription(client, { topic: 'example.items' });
      const cursor = { epoch: first.epoch, seq: first.seq - 2 };
      const resumed = await openSubscription(client, { topic: 'example.items', cursor });
      expect(resumed).toMatchObject({ mode: 'changes', epoch: first.epoch, seq: first.seq });
      expect(resumed.data).toEqual({
        items: [
          { seq: first.seq - 1, text: 'c' },
          { seq: first.seq, text: 'd' },
        ],
      });
      let previous = resumed.seq;
      for (const text of ['e', 'f']) {
        await callOk(client, 'example.append', { text });
        const event = await nextEvent(client, resumed.id);
        expect(event.prevSeq).toBe(previous);
        expect(event.seq).toBe(previous + 1);
        previous = event.seq;
      }
      const stale = await openSubscription(client, {
        topic: 'example.items',
        cursor: { epoch: 'another-epoch', seq: 1 },
      });
      expect(stale).toMatchObject({ mode: 'snapshot', reason: 'epoch-changed' });
      client.close();
    });

    test('原地刷新：改已有的一条不占新的 seq，发出来的 prevSeq 等于 seq；之后的增量照常接着编', async () => {
      const { client } = await openClient(host);
      const appended = await callOk(client, 'example.append', { text: '原来的' });
      const { seq } = exampleContract.methods.append.output.parse(appended);
      const open = await openSubscription(client, { topic: 'example.items' });
      await callOk(client, 'example.revise', { seq, text: '改过的' });
      expect(await nextEvent(client, open.id)).toMatchObject({
        epoch: open.epoch,
        prevSeq: open.seq,
        seq: open.seq,
        data: { seq, text: '改过的' },
      });
      await callOk(client, 'example.append', { text: '后来的' });
      expect(await nextEvent(client, open.id)).toMatchObject({
        prevSeq: open.seq,
        seq: open.seq + 1,
      });
      client.close();
    });

    test('host 编号的话题：epoch 是 hostEpoch，开场 0、之后每条加一，重订一律回整份', async () => {
      const { client, welcome } = await openClient(host);
      const open = await openSubscription(client, { topic: 'example.ticks' });
      expect(open).toMatchObject({
        epoch: welcome.hostEpoch,
        seq: 0,
        mode: 'snapshot',
        reason: 'no-cursor',
      });
      await callOk(client, 'example.burst', { count: 3, size: 0 });
      const events = [
        await nextEvent(client, open.id),
        await nextEvent(client, open.id),
        await nextEvent(client, open.id),
      ];
      expect(events.map((event) => [event.epoch, event.prevSeq, event.seq])).toEqual([
        [welcome.hostEpoch, 0, 1],
        [welcome.hostEpoch, 1, 2],
        [welcome.hostEpoch, 2, 3],
      ]);
      const sameEpoch = await openSubscription(client, {
        topic: 'example.ticks',
        cursor: { epoch: welcome.hostEpoch, seq: 3 },
      });
      expect(sameEpoch).toMatchObject({ mode: 'snapshot', reason: 'cursor-expired', seq: 0 });
      const otherEpoch = await openSubscription(client, {
        topic: 'example.ticks',
        cursor: { epoch: 'before-restart', seq: 3 },
      });
      expect(otherEpoch).toMatchObject({ mode: 'snapshot', reason: 'epoch-changed' });
      client.close();
    });

    test('一条连接没发出去的数据超过 64 MiB：直接断开这条连接、撤掉它的订阅，别的连接照常', async () => {
      // 这条连接经转发连 host：转发停住以后 host 发的都积在 host 那边。直连的话客户端在另一个进程里并行地读，
      // 读得跟上时内核一直收得下，积压到不了 64 MiB，host 也就不该断（需求 0121）
      const relay = await startRelay(Number(new URL(host.url).port));
      onTestFinished(() => relay.close());
      const { client } = await openClient({ url: relay.url, credential: host.credential });
      const { client: observer } = await openClient(host);
      const tag = nextId('flood');
      await openSubscription(client, { topic: 'example.ticks', args: { tag } });
      relay.stall();
      client.send({
        t: 'req',
        id: 'flood',
        method: 'example.burst',
        input: { count: 80, size: 1_048_576 },
      });
      await expect
        .poll(async () => readFile(host.logFile, 'utf8'), FLOOD_WAIT)
        .toContain('没发出去的数据超过');
      await expect
        .poll(async () => stats(observer, tag), FLOOD_WAIT)
        .toEqual({ live: 0, disposed: 1 });
      // host 已经断开了；转发接着送，客户端读完积着的就看到连接没打招呼就断了
      relay.restore();
      expect((await client.closed).code).toBe(1006);
      expect(await callOk(observer, 'example.echo', { text: '照常' })).toEqual({ text: '照常' });
      observer.close();
    });

    test('实现调 sink.reset()：发 sub.reset { epoch-changed }，撤掉这条订阅', async () => {
      const { client } = await openClient(host);
      const tag = nextId('reset');
      const open = await openSubscription(client, { topic: 'example.items', args: { tag } });
      await callOk(client, 'example.restartItems', {});
      expect(await client.next(frameOf('sub.reset', open.id))).toMatchObject({
        reason: 'epoch-changed',
      });
      expect(await stats(client, tag)).toEqual({ live: 0, disposed: 1 });
      client.close();
    });

    test('退订和断线都调订阅的 dispose()；退订不回帧', async () => {
      const { client } = await openClient(host);
      const { client: other } = await openClient(host);
      const tag = nextId('unsub');
      const args = { tag };
      const unsubscribed = await openSubscription(client, { topic: 'example.items', args });
      await openSubscription(other, { topic: 'example.items', args });
      expect(await stats(client, tag)).toEqual({ live: 2, disposed: 0 });
      client.send({ t: 'unsub', id: unsubscribed.id });
      other.close();
      await expect.poll(async () => stats(client, tag)).toEqual({ live: 0, disposed: 2 });
      const closedFrames = client.frames.filter(
        (frame) => frame.t === 'sub.closed' && frame.id === unsubscribed.id,
      );
      expect(closedFrames).toEqual([]);
      client.close();
    });

    test('同一个 id 再订：撤掉旧的、开新的', async () => {
      const { client } = await openClient(host);
      const tag = nextId('same-id');
      await openSubscription(client, { topic: 'example.items', args: { tag }, id: 'same-id' });
      await openSubscription(client, { topic: 'example.items', args: { tag }, id: 'same-id' });
      expect(await stats(client, tag)).toEqual({ live: 1, disposed: 1 });
      client.close();
    });

    test('没有这个话题回 sub.closed { NOT_FOUND }，参数不合回 sub.closed { INVALID_INPUT }', async () => {
      const { client } = await openClient(host);
      const missing = await subscribe(client, { topic: 'example.nothing' });
      expect(missing).toMatchObject({ t: 'sub.closed', error: { code: 'NOT_FOUND' } });
      const invalid = await subscribe(client, {
        topic: 'example.items',
        args: { appendWhileOpening: -1 },
      });
      expect(invalid).toMatchObject({ t: 'sub.closed', error: { code: 'INVALID_INPUT' } });
      client.close();
    });
  });

  test('服务变成不可用：调用回 UNAVAILABLE、订阅被关掉，openatelier.shell/host 的 status 推送变化；恢复后照常', async () => {
    const { client } = await openClient(host);
    const status = await openSubscription(client, { topic: 'openatelier.shell/host.status' });
    expect(status.data).toMatchObject({ services: { example: { state: 'online' } } });
    const items = await openSubscription(client, { topic: 'example.items' });

    await callOk(client, 'exampleControl.setStatus', {
      state: 'offline',
      reason: { 'zh-CN': '停了', en: 'Stopped' },
    });
    expect(await client.next(frameOf('sub.closed', items.id))).toMatchObject({
      error: { code: 'UNAVAILABLE', details: { state: 'offline' } },
    });
    expect(await nextEvent(client, status.id)).toMatchObject({
      prevSeq: 0,
      seq: 1,
      data: {
        services: { example: { state: 'offline', reason: { 'zh-CN': '停了', en: 'Stopped' } } },
      },
    });
    const refused = await call(client, 'example.echo', { text: 'x' });
    expect(refused.result).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
    const refusedSubscription = await subscribe(client, { topic: 'example.items' });
    expect(refusedSubscription).toMatchObject({ t: 'sub.closed', error: { code: 'UNAVAILABLE' } });

    await callOk(client, 'exampleControl.setStatus', { state: 'online' });
    expect(await nextEvent(client, status.id)).toMatchObject({
      seq: 2,
      data: { services: { example: { state: 'online' } } },
    });
    expect(await callOk(client, 'example.echo', { text: '回来了' })).toEqual({ text: '回来了' });
    client.close();
  });
});
