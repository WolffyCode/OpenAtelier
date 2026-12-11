import { hostIdSchema, pluginsContract, wireName, type RegistryEntry } from '@openatelier/protocol';
import { describe, expect, test, vi } from 'vitest';
import { testRegistryEntryOf } from '../plugins/testing.ts';
import { createTestHosts, TEST_ENDPOINT, TEST_HOST_ID } from './testing.ts';

const plugin = testRegistryEntryOf({ id: 'alice.counter', inject: [], apply: () => undefined });
const api = { level: 2, min: 2 };
const topic = wireName(pluginsContract, 'registry');

function openPlugins(peer: ReturnType<typeof createTestHosts>['peer'], plugins: RegistryEntry[]) {
  return peer.open(topic, { data: plugins, epoch: 'boot-1', seq: 0 });
}

describe('每台 host 的注册表（需求 0242）', () => {
  test('握手前和老 host 的信息未知，不订新话题；明确的空表和 false 保留', () => {
    const { hosts, peer } = createTestHosts();
    expect(hosts.byAddress(TEST_ENDPOINT.address)).toMatchObject({
      plugins: null,
      pluginApi: null,
      safeMode: null,
    });
    peer.accept();
    expect(hosts.get(TEST_HOST_ID)).toMatchObject({
      plugins: null,
      pluginApi: null,
      safeMode: null,
    });
    expect(peer.subscriptions(topic)).toHaveLength(0);
    peer.socket().drop();
    hosts.retryNow(TEST_ENDPOINT.address);
    peer.accept({ plugins: [], pluginApi: api, safeMode: false });
    expect(hosts.get(TEST_HOST_ID)).toMatchObject({ plugins: [], pluginApi: api, safeMode: false });
    expect(peer.subscriptions(topic)).toHaveLength(1);
  });

  test('握手、整份开场、增加替换移除都经 ctx.hosts 通知和读取', () => {
    const { hosts, peer } = createTestHosts({ endpoint: { ...TEST_ENDPOINT, isLocal: true } });
    const changed = vi.fn<() => void>();
    const stop = hosts.subscribe(changed);
    peer.accept({ plugins: [plugin], pluginApi: api, safeMode: true });
    const initial = hosts.get(TEST_HOST_ID);
    expect(initial).toMatchObject({ plugins: [plugin], pluginApi: api, safeMode: true });
    expect(hosts.local()).toBe(initial);
    expect(hosts.list()[0]).toBe(initial);
    expect(hosts.byAddress(TEST_ENDPOINT.address)).toBe(initial);
    const replacement = { ...plugin, generation: 2 };
    openPlugins(peer, [replacement]);
    expect(hosts.get(TEST_HOST_ID)?.plugins).toEqual([replacement]);
    const extra = { ...plugin, id: 'bob.counter' };
    changed.mockClear();
    peer.event(topic, {
      data: { changed: [plugin, extra], removed: [] },
      epoch: 'boot-1',
      prevSeq: 0,
      seq: 1,
    });
    expect(hosts.get(TEST_HOST_ID)?.plugins).toEqual([plugin, extra]);
    expect(changed).toHaveBeenCalledOnce();
    peer.event(topic, {
      data: { changed: [], removed: [plugin.id] },
      epoch: 'boot-1',
      prevSeq: 1,
      seq: 2,
    });
    expect(hosts.get(TEST_HOST_ID)?.plugins).toEqual([extra]);
    expect(initial?.plugins).toEqual([plugin]);
    stop();
  });

  test('重连握手替换旧表并重新取整份，旧传输推送不能改新状态', () => {
    const { hosts, peer } = createTestHosts();
    peer.accept({ plugins: [plugin], pluginApi: api, safeMode: false });
    const subscription = openPlugins(peer, [plugin]);
    const oldSocket = peer.socket();
    oldSocket.drop();
    expect(hosts.get(TEST_HOST_ID)?.plugins).toEqual([plugin]);
    hosts.retryNow(TEST_ENDPOINT.address);
    peer.accept({ plugins: [], pluginApi: { level: 3, min: 2 }, safeMode: true });
    expect(peer.subscriptions(topic)).toHaveLength(1);
    expect(peer.subscriptions(topic)[0]?.cursor).toBeUndefined();
    oldSocket.push({
      t: 'sub.event',
      id: subscription.id,
      data: { changed: [plugin], removed: [] },
      epoch: 'boot-1',
      prevSeq: 0,
      seq: 1,
    });
    expect(hosts.get(TEST_HOST_ID)).toMatchObject({
      plugins: [],
      pluginApi: { level: 3, min: 2 },
      safeMode: true,
    });
    peer.socket().drop();
    hosts.retryNow(TEST_ENDPOINT.address);
    peer.accept();
    expect(hosts.get(TEST_HOST_ID)).toMatchObject({
      plugins: null,
      pluginApi: null,
      safeMode: null,
    });
    expect(peer.subscriptions(topic)).toHaveLength(0);
  });

  test('两个 host 的插件表独立维护', () => {
    const { hosts, peer } = createTestHosts();
    peer.accept({ plugins: [plugin] });
    openPlugins(peer, [plugin]);
    const secondId = hostIdSchema.parse('host-b');
    hosts.add({ ...TEST_ENDPOINT, address: 'ws://host-b.test/ws' });
    peer.accept({ hostId: secondId, plugins: [] });
    openPlugins(peer, [{ ...plugin, generation: 2 }]);
    expect(hosts.get(TEST_HOST_ID)?.plugins).toEqual([plugin]);
    expect(hosts.get(secondId)?.plugins).toEqual([{ ...plugin, generation: 2 }]);
  });
});
