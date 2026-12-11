import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { createAppProtocolHandler } from './app-protocol.ts';

const WEB_ROOT = '/应用 包/Resources/web';
const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
  }
});

/** 一台假的本机 host：记下收到的请求路径，回一段脚本。 */
async function fakeHost(): Promise<{ address: string; requested: string[] }> {
  const requested: string[] = [];
  const server = createServer((request, response) => {
    requested.push(request.url ?? '');
    response.setHeader('content-type', 'text/javascript');
    response.end('export const fromHost = true;\n');
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('假 host 没在 TCP 端口上监听');
  }
  const { port } = address;
  return { address: `ws://127.0.0.1:${String(port)}/ws`, requested };
}

describe('openatelier://app 的请求（需求 0093、0242）', () => {
  test('/plugins/ 原样转给本机 host：中文、空格、+ 不被解码改写，查询串带上', async () => {
    const host = await fakeHost();
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHostAddress: async () => host.address,
      fetch: (url) => fetch(url),
    });
    const path = '/plugins/alice.%E6%BC%94%E7%A4%BA/1.0.0%2Bbuild%20x/~2/page.js';
    const response = await handle(new Request(`openatelier://app${path}?v=1`));
    expect(await response.text()).toBe('export const fromHost = true;\n');
    expect(host.requested).toEqual([`${path}?v=1`]);
  });

  test('本机 host 起不来时插件文件回 503，不去产物目录里找', async () => {
    const fetched: string[] = [];
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHostAddress: async () => undefined,
      fetch: async (url) => {
        fetched.push(url);
        return new Response('');
      },
    });
    const response = await handle(
      new Request('openatelier://app/plugins/alice.x/1.0.0/~1/page.js'),
    );
    expect(response.status).toBe(503);
    expect(fetched).toEqual([]);
  });

  test('别的路径取产物目录里的文件，出了产物目录的 404', async () => {
    const fetched: string[] = [];
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHostAddress: async () => undefined,
      fetch: async (url) => {
        fetched.push(url);
        return new Response('页面');
      },
    });
    expect(await (await handle(new Request('openatelier://app/index.html'))).text()).toBe('页面');
    expect(fetched).toEqual(['file:///%E5%BA%94%E7%94%A8%20%E5%8C%85/Resources/web/index.html']);
    const escaped = await handle(new Request('openatelier://app/..%2F..%2Fsecret'));
    expect(escaped.status).toBe(404);
  });
});
