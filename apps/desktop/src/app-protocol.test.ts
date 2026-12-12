import { RECORDED_SCRIPT, startRecordingHost, type RecordingHost } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { createAppProtocolHandler, type AppProtocolHost } from './app-protocol.ts';

const WEB_ROOT = '/应用 包/Resources/web';
const PLUGIN_PAGE = 'openatelier://app/plugins/alice.x/1.0.0/~1/page.js';
const CREDENTIAL = '凭据';
const hosts: RecordingHost[] = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) {
    await host.close();
  }
});

async function fakeHost(): Promise<RecordingHost> {
  const host = await startRecordingHost();
  hosts.push(host);
  return host;
}

/** 已经起好、地址是 `address` 的本机 host。 */
function hostAt(address: string): AppProtocolHost {
  const endpoint = { address, credential: CREDENTIAL };
  return { start: async () => endpoint, current: () => endpoint };
}

/** 取文件：记下取了哪些地址，都回 `body`。 */
function recordingFetch(fetched: string[], body = ''): (url: string) => Promise<Response> {
  return async (url) => {
    fetched.push(url);
    return new Response(body);
  };
}

describe('openatelier://app 的请求（需求 0093、0242）', () => {
  test('/plugins/ 原样转给本机 host：中文、空格、+ 不被解码改写，查询串带上', async () => {
    const host = await fakeHost();
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => hostAt(host.address),
      fetch: (url) => fetch(url),
      logUnavailable: () => undefined,
    });
    const path = '/plugins/alice.%E6%BC%94%E7%A4%BA/1.0.0%2Bbuild%20x/~2/page.js';
    const response = await handle(new Request(`openatelier://app${path}?v=1`));
    expect(await response.text()).toBe(RECORDED_SCRIPT);
    expect(host.requested).toEqual([`${path}?v=1`]);
  });

  test('请求方法原样带上：页面 HEAD 探插件文件，转给 host 的也是 HEAD（需求 0265）', async () => {
    const methods: string[] = [];
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => hostAt('ws://127.0.0.1:1/ws'),
      fetch: async (_url, init) => {
        methods.push(init?.method ?? 'GET');
        return new Response(null);
      },
      logUnavailable: () => undefined,
    });
    await handle(new Request(PLUGIN_PAGE, { method: 'HEAD' }));
    await handle(new Request(PLUGIN_PAGE));
    expect(methods).toEqual(['HEAD', 'GET']);
  });

  test('重新拉起换了端口：转到现在的端口，不用起好时的旧端口', async () => {
    const before = await fakeHost();
    const after = await fakeHost();
    let endpoint = { address: before.address, credential: CREDENTIAL };
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => ({
        start: async () => ({ address: before.address, credential: CREDENTIAL }),
        current: () => endpoint,
      }),
      fetch: (url) => fetch(url),
      logUnavailable: () => undefined,
    });
    await handle(new Request(PLUGIN_PAGE));
    endpoint = { address: after.address, credential: CREDENTIAL };

    await handle(new Request(PLUGIN_PAGE));

    expect(before.requested).toHaveLength(1);
    expect(after.requested).toEqual(['/plugins/alice.x/1.0.0/~1/page.js']);
  });

  test('还没起好先等起好再转', async () => {
    const host = await fakeHost();
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => ({
        start: async () => ({ address: host.address, credential: CREDENTIAL }),
        current: () => undefined,
      }),
      fetch: (url) => fetch(url),
      logUnavailable: () => undefined,
    });
    const response = await handle(new Request(PLUGIN_PAGE));
    expect(response.status).toBe(200);
    expect(host.requested).toHaveLength(1);
  });

  test('应用在退出不起 host、host 起不来、连不上：插件文件都回 503，不去产物目录里找', async () => {
    const fetched: string[] = [];
    const logged: unknown[] = [];
    const logUnavailable = (error: unknown): void => {
      logged.push(error);
    };
    const quitting = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => undefined,
      fetch: recordingFetch(fetched),
      logUnavailable,
    });
    const failedToStart = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => ({
        start: () => Promise.reject(new Error('host 起不来')),
        current: () => undefined,
      }),
      fetch: recordingFetch(fetched),
      logUnavailable,
    });
    const unreachable = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => hostAt('ws://127.0.0.1:1/ws'),
      fetch: () => Promise.reject(new TypeError('fetch failed')),
      logUnavailable,
    });

    for (const handle of [quitting, failedToStart, unreachable]) {
      expect((await handle(new Request(PLUGIN_PAGE))).status).toBe(503);
    }
    expect(fetched).toEqual([]);
    expect(logged.map(String)).toEqual(['Error: host 起不来', 'TypeError: fetch failed']);
  });

  test('别的路径取产物目录里的文件，出了产物目录的 404', async () => {
    const fetched: string[] = [];
    const handle = createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: async () => undefined,
      fetch: recordingFetch(fetched, '页面'),
      logUnavailable: () => undefined,
    });
    expect(await (await handle(new Request('openatelier://app/index.html'))).text()).toBe('页面');
    expect(fetched).toEqual(['file:///%E5%BA%94%E7%94%A8%20%E5%8C%85/Resources/web/index.html']);
    const escaped = await handle(new Request('openatelier://app/..%2F..%2Fsecret'));
    expect(escaped.status).toBe(404);
  });
});
