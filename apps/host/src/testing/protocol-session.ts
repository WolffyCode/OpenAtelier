// host 契约测试共用的几步：握手、发请求等回复（protocol.test.ts、plugins.test.ts 等）
import { pluginsContract, wireName, type Cursor, type HostFrame } from '@openatelier/sdk';
import { connectProtocolClient, frameOf, type ProtocolClient } from '@openatelier/testkit/node';

/** host 回的 `welcome`。 */
export type Welcome = Extract<HostFrame, { t: 'welcome' }>;

/** host 回的 `res`。 */
export type Response = Extract<HostFrame, { t: 'res' }>;

/** 订阅的回复：开了（`sub.open`）或者被关（`sub.closed`）。 */
export type SubscriptionReply = Extract<HostFrame, { t: 'sub.open' | 'sub.closed' }>;

/** 订阅上推来的一条 `sub.event`。 */
export type SubscriptionEvent = Extract<HostFrame, { t: 'sub.event' }>;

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

/**
 * 发一个 `req`，回 `output`。
 * @throws host 回错时
 */
export async function callOk(
  client: ProtocolClient,
  method: string,
  input: unknown,
): Promise<unknown> {
  const response = await call(client, method, input);
  if (!response.result.ok) {
    throw new Error(`${method} 失败：${JSON.stringify(response.result.error)}`);
  }
  return response.result.output;
}

/** 发一个 `sub`，等它开了或被关。 */
export async function subscribe(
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

/**
 * 发一个 `sub`，等它开了。
 * @throws 订阅被关时
 */
export async function openSubscription(
  client: ProtocolClient,
  request: { topic: string; args?: unknown; cursor?: Cursor; id?: string },
): Promise<Extract<HostFrame, { t: 'sub.open' }>> {
  const reply = await subscribe(client, request);
  if (reply.t !== 'sub.open') {
    throw new Error(`订阅 ${request.topic} 被关：${JSON.stringify(reply.error)}`);
  }
  return reply;
}

/** 等这个订阅的下一条 `sub.event`。 */
export function nextEvent(client: ProtocolClient, id: string): Promise<SubscriptionEvent> {
  return client.next(frameOf('sub.event', id));
}

const ACTIVATE_METHOD = wireName(pluginsContract, 'activate');

/**
 * 像页面那样请 host 把这几个插件的后台部分带起来（需求 0250：系统插件以外的不再启动就起）；等 host 回了（起好或起不来）。
 * @throws host 回错时
 */
export async function activatePlugins(
  client: ProtocolClient,
  ids: readonly string[],
): Promise<void> {
  for (const id of ids) {
    const { result } = await call(client, ACTIVATE_METHOD, { id });
    if (!result.ok) {
      throw new Error(`没能带起 ${id}：${JSON.stringify(result)}`);
    }
  }
}
