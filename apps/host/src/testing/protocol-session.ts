// host 契约测试共用的几步：握手、发请求等回复、等插件状态的变化（protocol.test.ts、plugins.test.ts 等）
import { pluginsContract, type HostFrame, type PluginInfo } from '@openatelier/sdk';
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

/**
 * 等 `plugins.installed` 的订阅 `subscription` 推来某个插件满足 `matches` 的那条信息，之前推来的不满足的跳过：
 * 起停的中间几步（比如停用收尾时报的「等待中」）也会推增量，不能拿到第一条就当成到了。
 */
export async function nextPluginChange(
  client: ProtocolClient,
  subscription: string,
  matches: (plugin: PluginInfo) => boolean,
): Promise<PluginInfo> {
  for (;;) {
    const event = await client.next(frameOf('sub.event', subscription));
    const { changed } = pluginsContract.topics.installed.event.parse(event.data);
    const found = changed.find(matches);
    if (found !== undefined) {
      return found;
    }
  }
}
