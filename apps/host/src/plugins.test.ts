// 插件机制的 host 契约测试（需求 0107）：起真实的 host 进程（入口 testing/plugin-lab-host.ts），直接收发协议帧
import {
  PLUGIN_API_LEVEL,
  PLUGIN_API_MIN_LEVEL,
  pluginsContract,
  z,
  type HostFrame,
  type PluginInfo,
} from '@openatelier/sdk';
import {
  connectProtocolClient,
  frameOf,
  startHostProcess,
  type HostProcess,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readAppVersion } from './app-version.ts';
import { BROKEN, DEMO_BACKEND, IMPOSTOR_ID } from './testing/plugin-lab.ts';

type Welcome = Extract<HostFrame, { t: 'welcome' }>;
type Response = Extract<HostFrame, { t: 'res' }>;

const LAB_ENTRY = new URL('testing/plugin-lab-host.ts', import.meta.url);
// 起真实进程要几百毫秒，机器忙时更久
const HOST_START_TIMEOUT_MS = 30_000;
const EXAMPLE_ID = 'openatelier.example';
const MAX_FAILURES = 3;
const INSTALLED_TOPIC = 'plugins.installed';
const installedTopic = pluginsContract.topics.installed;
const countSchema = z.object({ count: z.number() });

let requestCount = 0;

function nextId(prefix: string): string {
  requestCount += 1;
  return `${prefix}-${requestCount}`;
}

async function openClient(
  host: HostProcess,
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

function pluginIn(plugins: readonly PluginInfo[] | undefined, id: string): PluginInfo | undefined {
  return plugins?.find((plugin) => plugin.id === id);
}

/** 订 `plugins.installed`，返回开场的整份；之后的增量用 {@link nextChange} 等。 */
async function watchInstalled(
  client: ProtocolClient,
): Promise<{ id: string; plugins: PluginInfo[] }> {
  const id = nextId('installed');
  client.send({ t: 'sub', id, topic: INSTALLED_TOPIC, args: {} });
  const opening = await client.next(frameOf('sub.open', id));
  const { plugins } = installedTopic.snapshot.parse(opening.data);
  return { id, plugins };
}

/** 等 `installed` 推来某个插件满足条件的那条信息。 */
async function nextChange(
  client: ProtocolClient,
  subscription: string,
  matches: (plugin: PluginInfo) => boolean,
): Promise<PluginInfo> {
  for (;;) {
    const event = await client.next(frameOf('sub.event', subscription));
    const { changed } = installedTopic.event.parse(event.data);
    const found = changed.find(matches);
    if (found !== undefined) {
      return found;
    }
  }
}

describe('插件机制（真实 host 进程）', () => {
  let host: HostProcess;
  let client: ProtocolClient;
  let welcome: Welcome;

  beforeAll(async () => {
    host = await startHostProcess({ entry: LAB_ENTRY });
    ({ client, welcome } = await openClient(host));
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    client.close();
    await host.stop();
  });

  test('welcome 报这台 host 上的插件、插件接口级别、是不是安全模式；hostVersion 是软件的完整版本号', () => {
    expect(welcome.hostVersion).toBe(readAppVersion());
    expect(welcome.pluginApi).toEqual({ level: PLUGIN_API_LEVEL, min: PLUGIN_API_MIN_LEVEL });
    expect(welcome.safeMode).toBe(false);
    expect(pluginIn(welcome.plugins, EXAMPLE_ID)).toMatchObject({
      role: 'system',
      state: 'running',
      hasHost: true,
    });
    expect(pluginIn(welcome.plugins, DEMO_BACKEND.id)).toMatchObject({
      name: { 'zh-CN': '示例后台', en: 'Demo backend' },
      role: 'third-party',
      state: 'running',
      contract: 1,
      hasClient: false,
      hasHost: true,
      failures: 0,
    });
    expect(pluginIn(welcome.plugins, DEMO_BACKEND.id)?.version).toMatch(/^0\.0\.0-alpha/);
  });

  test('冒用别人服务名的插件起不来，写明是哪个服务；demo-backend 的服务不受影响', () => {
    expect(pluginIn(welcome.plugins, IMPOSTOR_ID)).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'service-not-owned', params: { service: DEMO_BACKEND.service } }],
    });
    expect(welcome.services[DEMO_BACKEND.service]).toEqual({ available: true });
  });

  test('第三方插件带插件 id 的服务：方法调得通，话题订得上、增量照推', async () => {
    const subscription = nextId('count');
    client.send({ t: 'sub', id: subscription, topic: `${DEMO_BACKEND.service}.count`, args: {} });
    const opening = await client.next(frameOf('sub.open', subscription));
    const before = countSchema.parse(opening.data).count;

    const response = await call(client, `${DEMO_BACKEND.service}.increment`, {});

    expect(response.result).toEqual({ ok: true, output: { count: before + 1 } });
    const event = await client.next(frameOf('sub.event', subscription));
    expect(event.data).toEqual({ count: before + 1 });
    client.send({ t: 'unsub', id: subscription });
  });

  test('停用：installed 推变化、服务撤掉；启用回来又起好；系统插件不能停用', async () => {
    const installed = await watchInstalled(client);
    expect(installed.plugins.map((plugin) => plugin.id)).toEqual([
      EXAMPLE_ID,
      DEMO_BACKEND.id,
      IMPOSTOR_ID,
      BROKEN.id,
    ]);

    const disabling = await call(client, 'plugins.setEnabled', {
      id: DEMO_BACKEND.id,
      enabled: false,
    });
    expect(disabling.result.ok).toBe(true);
    await nextChange(
      client,
      installed.id,
      (plugin) => plugin.id === DEMO_BACKEND.id && plugin.state === 'disabled',
    );
    const whileDisabled = await call(client, `${DEMO_BACKEND.service}.increment`, {});
    expect(whileDisabled.result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    await call(client, 'plugins.setEnabled', { id: DEMO_BACKEND.id, enabled: true });
    await nextChange(
      client,
      installed.id,
      (plugin) => plugin.id === DEMO_BACKEND.id && plugin.state === 'running',
    );
    const afterwards = await call(client, `${DEMO_BACKEND.service}.increment`, {});
    expect(afterwards.result).toEqual({ ok: true, output: { count: 1 } });

    const system = await call(client, 'plugins.setEnabled', { id: EXAMPLE_ID, enabled: false });
    expect(system.result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    client.send({ t: 'unsub', id: installed.id });
  });

  test('apply 抛错的插件：写明原因，自动重起，连着 3 次失败停下；重新加载清零再起', async () => {
    const installed = await watchInstalled(client);
    const current = pluginIn(installed.plugins, BROKEN.id);
    expect(current).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'apply-failed', params: { message: BROKEN.message } }],
    });
    if ((current?.failures ?? 0) < MAX_FAILURES) {
      await nextChange(
        client,
        installed.id,
        (plugin) => plugin.id === BROKEN.id && plugin.failures === MAX_FAILURES,
      );
    }

    const reloading = await call(client, 'plugins.reload', { id: BROKEN.id });

    expect(reloading.result.ok).toBe(true);
    await nextChange(
      client,
      installed.id,
      (plugin) => plugin.id === BROKEN.id && plugin.failures === 1,
    );
    client.send({ t: 'unsub', id: installed.id });
  });
});

test(
  '安全模式起的 host：第三方插件不起，出厂插件照常，welcome 写明',
  async () => {
    const host = await startHostProcess({ entry: LAB_ENTRY, env: { OPENATELIER_SAFE_MODE: '1' } });
    try {
      const { client, welcome } = await openClient(host);
      expect(welcome.safeMode).toBe(true);
      expect(pluginIn(welcome.plugins, DEMO_BACKEND.id)?.state).toBe('safe-mode');
      expect(pluginIn(welcome.plugins, EXAMPLE_ID)?.state).toBe('running');
      expect(welcome.services[DEMO_BACKEND.service]).toBeUndefined();
      client.close();
    } finally {
      await host.stop();
    }
  },
  HOST_START_TIMEOUT_MS,
);
