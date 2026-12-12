import { connectProtocolClient, frameOf, type ProtocolClient } from '@openatelier/testkit/node';
import { afterEach, expect, test } from 'vitest';
import {
  ManualTimers,
  startExampleHostInProcess,
  type ExampleHost,
} from './testing/example-hosts.ts';

// 都照内部引擎：握手 15 秒，租约 45 秒，每 10 秒查一次
const HELLO_TIMEOUT_MS = 15_000;
const LEASE_MS = 45_000;
const TEN_MINUTES_MS = 600_000;
// 掐断（不走关闭握手）时客户端看到的断开码
const ABNORMAL_CLOSURE = 1006;

let host: ExampleHost | undefined;

afterEach(async () => {
  await host?.stop();
  host = undefined;
});

async function ping(client: ProtocolClient, at: number): Promise<void> {
  client.send({ t: 'ping', at });
  await client.next((frame): frame is Extract<typeof frame, { t: 'pong' }> => {
    return frame.t === 'pong' && frame.at === at;
  });
}

test('连上后 15 秒内没收到 hello 就断开（注入的时钟）', async () => {
  const timers = new ManualTimers();
  host = await startExampleHostInProcess({ timers });
  const client = await connectProtocolClient(host.url);
  timers.advance(HELLO_TIMEOUT_MS - 1);
  expect((await client.hello(host.credential)).t).toBe('welcome');

  const silent = await connectProtocolClient(host.url);
  timers.advance(HELLO_TIMEOUT_MS);
  expect((await silent.closed).code).toBe(4001);
  client.close();
});

test('没发过 ping 的连接没有心跳租约，多久不说话都不断开（注入的时钟）', async () => {
  const timers = new ManualTimers();
  host = await startExampleHostInProcess({ timers });
  const client = await connectProtocolClient(host.url);
  await client.hello(host.credential);
  timers.advance(TEN_MINUTES_MS);
  client.send({ t: 'req', id: 'quiet', method: 'example.echo', input: { text: '还在' } });
  expect((await client.next(frameOf('res', 'quiet'))).result).toEqual({
    ok: true,
    output: { text: '还在' },
  });
  client.close();
});

test('第一次 ping 之后领 45 秒租约，收到任何帧都续；到期后下一次检查（每 10 秒一次）就断开（注入的时钟）', async () => {
  const timers = new ManualTimers();
  host = await startExampleHostInProcess({ timers });
  const client = await connectProtocolClient(host.url);
  await client.hello(host.credential);

  // 0 秒领租约，到 45 秒；10～40 秒的几次检查都不断开
  await ping(client, 1);
  timers.advance(LEASE_MS - 1);
  // 44.999 秒还连着；这一帧把租约续到 89.999 秒
  await ping(client, 2);
  // 50～80 秒的检查都没到期，90 秒那次查到过期，直接掐断
  timers.advance(LEASE_MS + 1);
  expect((await client.closed).code).toBe(ABNORMAL_CLOSURE);
  expect(client.frames.filter((frame) => frame.t === 'pong')).toHaveLength(2);
});
