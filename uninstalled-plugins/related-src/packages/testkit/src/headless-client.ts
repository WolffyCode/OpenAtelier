import {
  ConversationsService,
  createClientRoot,
  createWebSocketConnector,
  HostsService,
} from '@openatelier/client-core';
import { clientIdSchema } from '@openatelier/protocol';
import type { Context, HostEndpoint } from '@openatelier/sdk';

/**
 * 没有界面的客户端：只有到各台 host 的连接 `ctx.hosts` 和共享对话数据 `ctx.conversations`。
 * host 的 id 要等连上以后才知道（照内部引擎，认 host 在 `welcome` 里报的）：
 * `const hostId = await client.hosts.whenOnline(address)`；也可以 `client.hosts.byAddress(address)?.hostId`、
 * 或者 `client.hosts.list()` 列出所有连接再看。
 */
export interface HeadlessClient {
  readonly root: Context;
  readonly hosts: HostsService;
  readonly conversations: ConversationsService;
  /** 断开所有连接、不再重连。 */
  close(): Promise<void>;
}

/** 起无头客户端的参数：连哪几个 host 地址（各带凭据），以及在 `hello` 里报的版本。 */
export interface HeadlessClientOptions {
  readonly endpoints: readonly HostEndpoint[];
  readonly version?: string;
}

const HEADLESS_VERSION = '0.0.0-headless';

/**
 * 起一个无头客户端，没有界面时连 host 收发协议（假对话 host 的控制连接就用它）。平台能力取运行环境的全局对象：`WebSocket`、`setTimeout`、
 * `crypto.randomUUID`，浏览器和 Node 24 都有，所以在 Node 里也能直接起。
 */
export function startHeadlessClient(options: HeadlessClientOptions): HeadlessClient {
  const root = createClientRoot();
  const hosts = new HostsService(root, {
    platform: {
      connect: createWebSocketConnector(WebSocket),
      afterDelay: (delayMs, callback) => {
        const timer = setTimeout(callback, delayMs);
        return () => clearTimeout(timer);
      },
      now: () => Date.now(),
    },
    identity: {
      clientId: clientIdSchema.parse(crypto.randomUUID()),
      kind: 'shell',
      version: options.version ?? HEADLESS_VERSION,
    },
  });
  const conversations = new ConversationsService(root, {
    hosts,
    randomUUID: () => crypto.randomUUID(),
  });
  const removals = options.endpoints.map((endpoint) => hosts.add(endpoint));
  return {
    root,
    hosts,
    conversations,
    close: async () => {
      await Promise.all(removals.map((remove) => remove()));
    },
  };
}
