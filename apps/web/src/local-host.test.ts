import { createClientRoot, HostsService } from '@openatelier/client-core';
import { clientIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import type { LocalHostEndpoint, LocalHostSource } from './desktop-bridge.ts';
import { registerLocalHost } from './local-host.ts';

const FIRST = { address: 'ws://127.0.0.1:4100/ws', credential: 'c'.repeat(43) };
const MOVED = { address: 'ws://127.0.0.1:4200/ws', credential: 'c'.repeat(43) };

// 传输永远连不上：这里只看登记交给了 ctx.hosts
function hostsService(): HostsService {
  return new HostsService(createClientRoot(), {
    platform: {
      connect: () => ({ send: () => undefined, close: () => undefined }),
      afterDelay: () => () => undefined,
      now: () => 0,
    },
    identity: { clientId: clientIdSchema.parse('test-page'), kind: 'page', version: '0.0.0-test' },
  });
}

/** 手动推进的来源：`move` 装作 host 重新拉起换了端口。 */
function manualSource(): LocalHostSource & { move(endpoint: LocalHostEndpoint): void } {
  const listeners = new Set<(endpoint: LocalHostEndpoint) => void>();
  return {
    current: () => Promise.resolve(FIRST),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    move(endpoint) {
      for (const listener of listeners) {
        listener(endpoint);
      }
    },
  };
}

function addressesOf(hosts: HostsService): { address: string; isLocal: boolean }[] {
  return hosts.list().map(({ address, isLocal }) => ({ address, isLocal }));
}

describe('登记本机 host', () => {
  test('来源给出地址后登记进 ctx.hosts，标成本机', async () => {
    const hosts = hostsService();
    await registerLocalHost(hosts, manualSource());
    expect(addressesOf(hosts)).toEqual([{ address: FIRST.address, isLocal: true }]);
  });

  test('host 换了地址：撤掉旧的、登记新的；撤掉登记后不再跟着变', async () => {
    const hosts = hostsService();
    const source = manualSource();
    const unregister = await registerLocalHost(hosts, source);
    source.move(MOVED);
    await expect
      .poll(() => addressesOf(hosts))
      .toEqual([{ address: MOVED.address, isLocal: true }]);
    await unregister();
    expect(hosts.list()).toEqual([]);
    source.move(FIRST);
    await Promise.resolve();
    expect(hosts.list()).toEqual([]);
  });
});
