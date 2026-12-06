import { readFile } from 'node:fs/promises';
import { connectProtocolClient, frameOf, type ProtocolClient } from '@openatelier/testkit/node';
import type { Cursor, HostFrame } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  exampleContract,
  exampleControlContract,
  SECRET_FAILURE_TEXT,
} from './testing/example-plugin.ts';
import {
  startExampleHostInProcess,
  startExampleHostProcess,
  type ExampleHost,
} from './testing/example-hosts.ts';

type Welcome = Extract<HostFrame, { t: 'welcome' }>;
type Response = Extract<HostFrame, { t: 'res' }>;
type SubscriptionReply = Extract<HostFrame, { t: 'sub.open' | 'sub.closed' }>;
type SubscriptionEvent = Extract<HostFrame, { t: 'sub.event' }>;

// 起真实进程要几百毫秒，机器忙时更久
const HOST_START_TIMEOUT_MS = 30_000;

let requestCount = 0;

function nextId(prefix: string): string {
  requestCount += 1;
  return `${prefix}-${requestCount}`;
}

async function openClient(
  host: ExampleHost,
): Promise<{ client: ProtocolClient; welcome: Welcome }> {
  const client = await connectProtocolClient(host.url);
  const reply = await client.hello(host.credential);
  if (reply.t !== 'welcome') {
    throw new Error(`握手被拒：${reply.reason}`);
  }
  return { client, welcome: reply };
}

async function call(client: ProtocolClient, method: string, input: unknown): Promise<Response> {
  const id = nextId('req');
  client.send({ t: 'req', id, method, input });
  return client.next(frameOf('res', id));
}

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
    test('凭据对、协议版本一致时回 welcome：host 的身份、角色和各服务的可用状态', async () => {
      const { client, welcome } = await openClient(host);
      expect(welcome).toMatchObject({
        protocol: 1,
        hostId: host.hostId,
        hostVersion: expect.any(String),
        role: 'window',
        services: {
          host: { available: true },
          example: { available: true },
          exampleControl: { available: true },
        },
      });
      expect(welcome.hostEpoch).not.toBe('');
      client.close();
    });

    test('凭据不对时回 hello.rejected { bad-credential }，然后断开', async () => {
      const client = await connectProtocolClient(host.url);
      const reply = await client.hello('not-the-credential');
      expect(reply).toEqual({ t: 'hello.rejected', reason: 'bad-credential', hostProtocol: 1 });
      expect((await client.closed).code).toBe(4401);
    });

    test('协议版本不一致时回 hello.rejected { protocol-mismatch }，然后断开', async () => {
      const client = await connectProtocolClient(host.url);
      const reply = await client.hello(host.credential, 2);
      expect(reply).toEqual({ t: 'hello.rejected', reason: 'protocol-mismatch', hostProtocol: 1 });
      expect((await client.closed).code).toBe(4003);
      // 以后的版本 hello 长得可能不一样，照样回 protocol-mismatch 而不是当坏帧断开
      const future = await connectProtocolClient(host.url);
      future.send({ t: 'hello', protocol: 3, token: 'new-shape' });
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
      const { client } = await openClient(host);
      const { client: observer } = await openClient(host);
      const tag = nextId('flood');
      await openSubscription(client, { topic: 'example.ticks', args: { tag } });
      // 一口气推 80 条 1 MiB 的增量：同一轮事件循环里写不出去，全积在这条连接上
      client.send({
        t: 'req',
        id: 'flood',
        method: 'example.burst',
        input: { count: 80, size: 1_048_576 },
      });
      expect((await client.closed).code).toBe(1006);
      await expect.poll(async () => readFile(host.logFile, 'utf8')).toContain('没发出去的数据超过');
      await expect.poll(async () => stats(observer, tag)).toEqual({ live: 0, disposed: 1 });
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

  test('服务变成不可用：调用回 UNAVAILABLE、订阅被关掉，host.status 推送变化；恢复后照常', async () => {
    const { client } = await openClient(host);
    const status = await openSubscription(client, { topic: 'host.status' });
    expect(status.data).toMatchObject({ services: { example: { available: true } } });
    const items = await openSubscription(client, { topic: 'example.items' });

    await callOk(client, 'exampleControl.setStatus', { available: false, reason: 'crashed' });
    expect(await client.next(frameOf('sub.closed', items.id))).toMatchObject({
      error: { code: 'UNAVAILABLE', details: { reason: 'crashed' } },
    });
    expect(await nextEvent(client, status.id)).toMatchObject({
      prevSeq: 0,
      seq: 1,
      data: { services: { example: { available: false, reason: 'crashed' } } },
    });
    const refused = await call(client, 'example.echo', { text: 'x' });
    expect(refused.result).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
    const refusedSubscription = await subscribe(client, { topic: 'example.items' });
    expect(refusedSubscription).toMatchObject({ t: 'sub.closed', error: { code: 'UNAVAILABLE' } });

    await callOk(client, 'exampleControl.setStatus', { available: true });
    expect(await nextEvent(client, status.id)).toMatchObject({
      seq: 2,
      data: { services: { example: { available: true } } },
    });
    expect(await callOk(client, 'example.echo', { text: '回来了' })).toEqual({ text: '回来了' });
    client.close();
  });
});
