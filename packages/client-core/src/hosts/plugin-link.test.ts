import {
  defineRpc,
  defineService,
  defineTopic,
  pluginsContract,
  type PluginInfo,
  type Context,
  z,
} from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { InstalledPluginsService } from '../plugins/installed-plugins-service.ts';
import { PluginRoster } from '../plugins/plugin-roster.ts';
import { TEST_APP } from '../plugins/app-info.ts';
import { testManifestOf } from '../plugins/testing.ts';
import { createTestHosts, TEST_ENDPOINT, TEST_HOST_ID as hostId } from './testing.ts';

const pluginId = 'alice.counter';
const counter = defineService(`${pluginId}/counter`, {
  version: '1.0',
  methods: {
    increment: defineRpc({
      input: z.object({}),
      output: z.number(),
      risk: 'safe',
      describe: '加一',
    }),
  },
  topics: {
    count: defineTopic({
      args: z.object({}),
      snapshot: z.number(),
      event: z.number(),
      sequence: 'host',
      describe: '计数',
    }),
  },
});
const plugin: PluginInfo = {
  id: pluginId,
  name: '计数',
  version: '0.0.0-alpha',
  role: 'third-party',
  state: 'running',
  contract: 1,
  hasClient: true,
  hasHost: true,
  components: [],
  diagnostics: [],
  failures: 0,
};

async function installCounter(root: Context): Promise<void> {
  const installed = new InstalledPluginsService(root, {
    roster: new PluginRoster(),
    app: TEST_APP,
  });
  await installed.install([
    {
      id: pluginId,
      role: 'third-party',
      manifest: { ...testManifestOf(pluginId), contract: 1 },
      load: () => Promise.resolve({ inject: [], apply: () => undefined }),
    },
  ]);
}

async function setup() {
  const environment = createTestHosts();
  await installCounter(environment.root);
  return { ...environment, proxy: environment.hosts.proxy(counter) };
}

function report(peer: ReturnType<typeof createTestHosts>['peer'], plugins: PluginInfo[]) {
  peer.open('plugins.installed', { data: { plugins }, epoch: 'boot-1', seq: 0 });
}

describe('插件服务在发帧前核对两半', () => {
  test.each([
    { plugins: [], reason: 'not-installed' },
    { plugins: [{ ...plugin, state: 'disabled' }], reason: 'not-running' },
    { plugins: [{ ...plugin, contract: 2 }], reason: 'contract-mismatch' },
  ])('$reason 不发请求，UNAVAILABLE 带原因和契约', async ({ plugins, reason }) => {
    const { peer, proxy } = await setup();
    peer.accept({ plugins });
    const result = proxy.call('increment', { hostId });
    // 旧实现会发请求；给它回包，让失败落在断言上，避免等超时。
    if (peer.requests().length > 0) {
      peer.reply(`${counter.name}.increment`, { output: 1 });
    }
    await expect(result).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      details: { reason, plugin: pluginId, pageContract: 1 },
    });
    expect(peer.socket().received.filter((frame) => frame.t === 'req')).toHaveLength(0);
  });

  test('老 host 与匹配的契约照常发', async () => {
    const { peer, proxy, hosts } = await setup();
    peer.accept();
    const pending = proxy.call('increment', { hostId });
    peer.reply(`${counter.name}.increment`, { output: 1 });
    await expect(pending).resolves.toBe(1);
    peer.socket().drop();
    hosts.retryNow(TEST_ENDPOINT.address);
    peer.accept({ plugins: [plugin] });
    const linked = proxy.call('increment', { hostId });
    peer.reply(`${counter.name}.increment`, { output: 2 });
    await expect(linked).resolves.toBe(2);
  });

  test('host 明确没装任何插件时，核心短名方法仍发出请求', async () => {
    const { hosts, peer } = await setup();
    peer.accept({ plugins: [] });
    const result = hosts.proxy(pluginsContract).call('reload', { hostId, id: pluginId });
    const settled = result.catch((error: unknown) => error);
    expect(peer.requests('plugins.reload')).toEqual([
      expect.objectContaining({ t: 'req', method: 'plugins.reload', input: { id: pluginId } }),
    ]);
    peer.reply('plugins.reload', { output: {} });
    await expect(settled).resolves.toEqual({});
  });

  test('重连排着的请求按新握手再检查', async () => {
    const { hosts, peer, proxy } = await setup();
    peer.accept({ plugins: [plugin] });
    peer.socket().drop();
    hosts.retryNow(TEST_ENDPOINT.address);
    const pending = proxy.call('increment', { hostId });
    peer.accept({ plugins: [{ ...plugin, contract: 2 }] });
    if (peer.requests().length > 0) {
      peer.reply(`${counter.name}.increment`, { output: 1 });
    }
    await expect(pending).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      details: { reason: 'contract-mismatch', hostContract: 2 },
    });
    expect(peer.requests()).toHaveLength(0);
  });

  test('没有页面清单仍拦没安装和没运行，只有级别不比较', async () => {
    const { hosts, peer } = createTestHosts();
    const proxy = hosts.proxy(counter);
    peer.accept({ plugins: [] });
    const pending = proxy.call('increment', { hostId });
    if (peer.requests().length > 0) {
      peer.reply(`${counter.name}.increment`, { output: 1 });
    }
    await expect(pending).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      details: { reason: 'not-installed' },
    });
    report(peer, [{ ...plugin, contract: 2 }]);
    const allowed = proxy.call('increment', { hostId });
    peer.reply(`${counter.name}.increment`, { output: 2 });
    await expect(allowed).resolves.toBe(2);
  });

  test('页面后来装上目标清单，也会重新核对已经开着的话题', async () => {
    const { hosts, peer, root } = createTestHosts();
    peer.accept({ plugins: [{ ...plugin, contract: 2 }] });
    const handle = hosts.proxy(counter).watch(
      'count',
      { hostId },
      {
        onOpening: () => undefined,
        onEvent: () => undefined,
      },
    );
    expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(1);
    await installCounter(root);
    await vi.waitFor(() => expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(0));
    handle.close();
  });

  test('话题等插件匹配，运行中失配也停；恢复续订，不回调关闭，主动退订不复活', async () => {
    const { peer, proxy } = await setup();
    peer.accept({ plugins: [{ ...plugin, contract: 2 }] });
    const listener = {
      onOpening: vi.fn<() => void>(),
      onEvent: vi.fn<() => void>(),
      onClosed: vi.fn<() => void>(),
    };
    const handle = proxy.watch('count', { hostId }, listener);
    expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(0);
    report(peer, [plugin]);
    expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(1);
    const opening = peer.open(`${counter.name}.count`, { data: 0, epoch: 'boot-1', seq: 0 });
    report(peer, [{ ...plugin, state: 'disabled' }]);
    expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(0);
    peer
      .socket()
      .push({ t: 'sub.event', id: opening.id, data: 1, epoch: 'boot-1', prevSeq: 0, seq: 1 });
    expect(listener.onEvent).not.toHaveBeenCalled();
    report(peer, [plugin]);
    expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(1);
    expect(listener.onClosed).not.toHaveBeenCalled();
    report(peer, []);
    handle.close();
    report(peer, [plugin]);
    expect(peer.subscriptions(`${counter.name}.count`)).toHaveLength(0);
  });
});
