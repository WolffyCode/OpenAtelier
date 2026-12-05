import { connectProtocolClient, frameOf } from '@openatelier/testkit/node';
import { afterEach, expect, test } from 'vitest';
import {
  ManualTimers,
  startExampleHostInProcess,
  type ExampleHost,
} from './testing/example-hosts.ts';

const HELLO_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 45_000;
// 掐断（不走关闭握手）时客户端看到的断开码
const ABNORMAL_CLOSURE = 1006;

let host: ExampleHost | undefined;

afterEach(async () => {
  await host?.stop();
  host = undefined;
});

test('连上后 5 秒内没收到 hello 就断开（注入的时钟）', async () => {
  const timers = new ManualTimers();
  host = await startExampleHostInProcess(timers);
  const client = await connectProtocolClient(host.url);
  timers.advance(HELLO_TIMEOUT_MS - 1);
  const reply = await client.hello(host.credential);
  expect(reply.t).toBe('welcome');

  const silent = await connectProtocolClient(host.url);
  timers.advance(HELLO_TIMEOUT_MS);
  expect((await silent.closed).code).toBe(4001);
  client.close();
});

test('45 秒没收到任何帧就断开；收到 ping 回 pong 并重新计时（注入的时钟）', async () => {
  const timers = new ManualTimers();
  host = await startExampleHostInProcess(timers);
  const client = await connectProtocolClient(host.url);
  await client.hello(host.credential);

  timers.advance(IDLE_TIMEOUT_MS - 1);
  client.send({ t: 'ping', at: 1 });
  expect(await client.next(frameOf('pong'))).toEqual({ t: 'pong', at: 1 });

  timers.advance(IDLE_TIMEOUT_MS - 1);
  client.send({ t: 'req', id: 'still-here', method: 'example.echo', input: { text: '在' } });
  await client.next(frameOf('res', 'still-here'));

  timers.advance(IDLE_TIMEOUT_MS);
  expect((await client.closed).code).toBe(ABNORMAL_CLOSURE);
});
