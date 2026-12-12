import { defineConfig, type ConfigDefinition } from '@openatelier/config';
import { RemoteError, type ConfigProblem } from '@openatelier/protocol';
import { generalConfig, hostIdSchema, keybindingsConfig, z } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT, TEST_HOST_ID } from '../hosts/testing.ts';
import { PluginTable } from '../plugins/plugin-table.ts';
import { ConfigService } from './config-service.ts';

const TOPIC = 'openatelier.shell/config.values';
// 主机范围的配置分类：内核自己现在没有这种分类（需求 0261 删了模型提供方），测范围用测试自己定义的一个
const boardConfig = defineConfig({
  category: 'board',
  scope: 'host',
  version: 1,
  schema: z.object({ notes: z.record(z.string(), z.unknown()).default({}) }),
});
const LOCAL_ENDPOINT = { ...TEST_ENDPOINT, address: 'ws://local.test/ws', isLocal: true };
const MOVED_ENDPOINT = { ...TEST_ENDPOINT, address: 'ws://local.test:2/ws', isLocal: true };
const SYNTAX_PROBLEM: ConfigProblem = {
  kind: 'syntax',
  file: '/data/config/general.json',
  path: [],
  position: { line: 2, column: 3 },
};

/** 内存里的「上次留在本地的值」。 */
function memoryCache(initial: Readonly<Record<string, unknown>> = {}) {
  const stored = new Map(Object.entries(initial));
  return {
    stored,
    cache: {
      read: (category: string) => stored.get(category),
      write: (category: string, values: unknown) => {
        stored.set(category, values);
      },
    },
  };
}

/** 只有本机 host 的一套；`accept` 之后才算连上。 */
async function setup(cached: Readonly<Record<string, unknown>> = {}) {
  const testHosts = createTestHosts({ endpoint: LOCAL_ENDPOINT });
  const { cache, stored } = memoryCache(cached);
  const config = new ConfigService(testHosts.root, {
    hosts: testHosts.hosts,
    cache,
    pluginTable: new PluginTable(),
  });
  const open = (values: unknown, problems: readonly ConfigProblem[] = []): void => {
    testHosts.peer.open(TOPIC, { data: { values, problems }, epoch: 'boot-1', seq: 0 });
  };
  return { ...testHosts, config, stored, open };
}

describe('连上之前', () => {
  test('没有留过：默认值；留过：上次的值，不合规则的项当没写', async () => {
    const fresh = await setup();
    expect(fresh.config.get(generalConfig)).toEqual({ startup: 'last-canvas' });
    const cached = await setup({ general: { language: 'en', startup: 'blank' } });
    expect(cached.config.get(generalConfig)).toEqual({ language: 'en', startup: 'last-canvas' });
    const damaged = await setup({ general: 'not an object' });
    expect(damaged.config.get(generalConfig)).toEqual({ startup: 'last-canvas' });
  });

  test('改配置：UNAVAILABLE', async () => {
    const { config } = await setup();
    const update = config.update(generalConfig, [{ op: 'remove', path: ['language'] }]);
    await expect(update).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(update).rejects.toBeInstanceOf(RemoteError);
  });
});

describe('连上以后', () => {
  test('以 host 的为准，留一份在本地；变了通知，没变不通知', async () => {
    const { config, peer, open, stored } = await setup({ general: { language: 'en' } });
    const listener = vi.fn<() => void>();
    const stop = config.watch(generalConfig, listener);
    peer.accept();
    open({ language: 'zh-CN' });
    expect(config.get(generalConfig).language).toBe('zh-CN');
    expect(stored.get('general')).toEqual({ language: 'zh-CN' });
    expect(listener).toHaveBeenCalledTimes(1);
    const event = { epoch: 'boot-1', data: { values: { language: 'zh-CN' }, problems: [] } };
    peer.event(TOPIC, { ...event, prevSeq: 0, seq: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    peer.event(TOPIC, {
      epoch: 'boot-1',
      data: { values: {}, problems: [] },
      prevSeq: 1,
      seq: 2,
    });
    expect(config.get(generalConfig).language).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('文件有问题：说得出来，值照用；好了就没了', async () => {
    const { config, peer, open } = await setup();
    const listener = vi.fn<() => void>();
    config.watch(generalConfig, listener);
    expect(config.problems(generalConfig)).toEqual([]);
    peer.accept();
    open({ language: 'en' }, [SYNTAX_PROBLEM]);
    expect(config.get(generalConfig).language).toBe('en');
    expect(config.problems(generalConfig)).toEqual([SYNTAX_PROBLEM]);
    peer.event(TOPIC, {
      epoch: 'boot-1',
      data: { values: { language: 'en' }, problems: [] },
      prevSeq: 0,
      seq: 1,
    });
    expect(config.problems(generalConfig)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('只订用到的那几类，一类订一次', async () => {
    const { config, peer } = await setup();
    config.get(generalConfig);
    config.watch(generalConfig, () => undefined);
    peer.accept();
    config.get(generalConfig);
    config.get(keybindingsConfig);
    config.problems(keybindingsConfig);
    expect(peer.subscriptions(TOPIC).map(({ args }) => args)).toEqual([
      { category: 'general' },
      { category: 'keybindings' },
    ]);
  });

  test('改配置：发给本机 host；host 拒了，错误原样交给调用方', async () => {
    const { config, peer } = await setup();
    peer.accept();
    const changes = [{ op: 'set' as const, path: ['language'], value: 'en' }];
    const accepted = config.update(generalConfig, changes);
    await settle();
    const request = peer.reply('openatelier.shell/config.update', { output: {} });
    expect(request.input).toEqual({ category: 'general', changes });
    await expect(accepted).resolves.toBeUndefined();
    const refused = config.update(generalConfig, changes);
    await settle();
    peer.reply('openatelier.shell/config.update', {
      error: { code: 'CONFLICT', message: '文件解析不了' },
    });
    await expect(refused).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('本机 host 换了地址：跟过去重新订；断开期间照旧读得到', async () => {
    const { config, hosts, peer, open, removeEndpoint } = await setup();
    config.get(generalConfig);
    peer.accept();
    open({ language: 'en' });
    await removeEndpoint();
    expect(config.get(generalConfig).language).toBe('en');
    hosts.add(MOVED_ENDPOINT);
    peer.accept();
    expect(hosts.local()?.hostId).toBe(TEST_HOST_ID);
    open({ language: 'zh-CN' });
    expect(config.get(generalConfig).language).toBe('zh-CN');
  });
});

function closeCategory(peer: ReturnType<typeof createTestHosts>['peer']): void {
  const subscription = peer.subscriptions(TOPIC)[0];
  if (subscription === undefined) {
    throw new Error('没有订阅');
  }
  peer.socket().push({
    t: 'sub.closed',
    id: subscription.id,
    error: { code: 'NOT_FOUND', message: '分类已撤销' },
  });
}

describe('配置的范围（需求 0245）', () => {
  test('主机范围的分类经 forHost 写明本机 host：读、改都发给它', async () => {
    const { config, peer, open } = await setup();
    peer.accept();
    const hostConfig = config.forHost(TEST_HOST_ID);
    expect(hostConfig.get(boardConfig)).toEqual({ notes: {} });
    open({ notes: { mine: { name: '我的' } } });
    expect(hostConfig.get(boardConfig).notes['mine']).toEqual({ name: '我的' });
    const changes = [{ op: 'remove' as const, path: ['notes', 'mine'] }];
    const update = hostConfig.update(boardConfig, changes);
    await settle();
    const request = peer.reply('openatelier.shell/config.update', { output: {} });
    expect(request.input).toEqual({ category: 'board', changes });
    await expect(update).resolves.toBeUndefined();
  });

  test('混用范围：直接读主机范围的、经 forHost 读设备范围的都抛（插件的 js 不经类型检查）', async () => {
    const { config, peer } = await setup();
    peer.accept();
    // 插件的 js 拿到的就是这种不分范围的样子
    const deviceFromJs: { get(definition: ConfigDefinition): unknown } = config;
    expect(() => deviceFromJs.get(boardConfig)).toThrow('host 范围');
    const hostFromJs: { get(definition: ConfigDefinition): unknown } = config.forHost(TEST_HOST_ID);
    expect(() => hostFromJs.get(generalConfig)).toThrow('device 范围');
  });

  test('forHost 拿到的结果存下来：本机 host 后来不是它了，再读、再改都抛，不落到别的主机上', async () => {
    const { config, peer, removeEndpoint } = await setup();
    peer.accept();
    const hostConfig = config.forHost(TEST_HOST_ID);
    expect(hostConfig.get(boardConfig)).toEqual({ notes: {} });
    await removeEndpoint();
    expect(() => hostConfig.get(boardConfig)).toThrow('多主机');
    await expect(hostConfig.update(boardConfig, [])).rejects.toThrow('多主机');
  });

  test('forHost 只认本机 host：没连上、别的主机都抛', async () => {
    const { config, peer } = await setup();
    expect(() => config.forHost(TEST_HOST_ID)).toThrow('多主机');
    peer.accept();
    expect(() => config.forHost(hostIdSchema.parse('host-elsewhere'))).toThrow('多主机');
  });
});

test('分类被关闭后保留缓存，get 不重试，下次 watch 重新订阅', async () => {
  const { config, peer, open } = await setup();
  const stop = config.watch(generalConfig, () => undefined);
  peer.accept();
  open({ language: 'en' });
  closeCategory(peer);
  const count = peer.socket().received.length;
  expect(config.get(generalConfig).language).toBe('en');
  expect(config.get(generalConfig).language).toBe('en');
  expect(peer.socket().received).toHaveLength(count);
  stop();
  config.watch(generalConfig, () => undefined);
  expect(peer.subscriptions(TOPIC)).toHaveLength(1);
  open({ language: 'zh-CN' });
  expect(config.get(generalConfig).language).toBe('zh-CN');
});

test('分类撤着时 update 被拒并清理句柄，恢复后直接写入 get 已是新值', async () => {
  const { config, peer, open } = await setup();
  config.get(generalConfig);
  peer.accept();
  open({ language: 'en' });
  closeCategory(peer);
  const refused = config.update(generalConfig, [{ op: 'remove', path: ['language'] }]);
  await settle();
  closeCategory(peer);
  peer.reply('openatelier.shell/config.update', {
    error: { code: 'NOT_FOUND', message: '分类已撤销' },
  });
  await expect(refused).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(peer.subscriptions(TOPIC)).toHaveLength(0);
  expect(config.get(generalConfig).language).toBe('en');
  const writing = config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'zh-CN' }]);
  await settle();
  expect(peer.subscriptions(TOPIC)).toHaveLength(1);
  open({ language: 'zh-CN' });
  peer.reply('openatelier.shell/config.update', { output: {} });
  await writing;
  expect(config.get(generalConfig).language).toBe('zh-CN');
});

test('连续拒订再观察后重连，只保留当前一条配置订阅', async () => {
  const { config, peer, scheduler } = await setup();
  config.watch(generalConfig, () => undefined);
  peer.accept();
  for (let refusal = 0; refusal < 3; refusal += 1) {
    closeCategory(peer);
    config.watch(generalConfig, () => undefined);
  }
  expect(peer.subscriptions(TOPIC)).toHaveLength(1);
  peer.socket().drop();
  scheduler.advance(1500);
  peer.accept();
  expect(peer.subscriptions(TOPIC)).toHaveLength(1);
});
