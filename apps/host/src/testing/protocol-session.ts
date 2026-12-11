// host 契约测试共用的几步：握手、发请求等回复（protocol.test.ts、plugins.test.ts 等）
import type { HostFrame } from '@openatelier/sdk';
import { connectProtocolClient, frameOf, type ProtocolClient } from '@openatelier/testkit/node';

/** host 回的 `welcome`。 */
export type Welcome = Extract<HostFrame, { t: 'welcome' }>;

/** host 回的 `res`。 */
export type Response = Extract<HostFrame, { t: 'res' }>;

let requestCount = 0;

/** 这个测试进程里不重复的请求号、订阅号。 */
export function nextId(prefix: string): string {
  requestCount += 1;
  return `${prefix}-${requestCount}`;
}

/**
 * 连上 host、握手。
 * @throws 握手被拒时
 */
export async function openClient(host: {
  readonly url: string;
  readonly credential: string;
}): Promise<{ client: ProtocolClient; welcome: Welcome }> {
  const client = await connectProtocolClient(host.url);
  const reply = await client.hello(host.credential);
  if (reply.t !== 'welcome') {
    throw new Error(`握手被拒：${reply.reason}`);
  }
  return { client, welcome: reply };
}

/** 发一个 `req`，等它的 `res`。 */
export async function call(
  client: ProtocolClient,
  method: string,
  input: unknown,
): Promise<Response> {
  const id = nextId('req');
  client.send({ t: 'req', id, method, input });
  return client.next(frameOf('res', id));
}
