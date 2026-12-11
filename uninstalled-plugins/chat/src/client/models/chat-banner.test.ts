import type { HostConnectionInfo } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { chatBannerOf } from './chat-banner.ts';
import { conversationOf, TEST_HOST } from './chat-test-data.ts';

const RETRY_AT = 1_000;

function connectionOf(patch: Partial<HostConnectionInfo> = {}): HostConnectionInfo {
  return {
    address: 'ws://host-1.test/ws',
    hostId: TEST_HOST,
    state: 'online',
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: 'e1',
    hostVersion: '0.0.0',
    services: { agents: { available: true } },
    plugins: null,
    pluginApi: null,
    safeMode: null,
    rejection: null,
    ...patch,
  };
}

describe('agent对话框顶上那一条', () => {
  test('连接层：还没登记、在连是连接中；断了带下次重试的时刻；被拒', () => {
    expect(chatBannerOf(undefined, undefined)).toEqual({ kind: 'connecting' });
    expect(chatBannerOf(connectionOf({ state: 'connecting' }), undefined)).toEqual({
      kind: 'connecting',
    });
    expect(
      chatBannerOf(connectionOf({ state: 'offline', nextRetryAt: RETRY_AT }), undefined),
    ).toEqual({
      kind: 'offline',
      retryAt: RETRY_AT,
    });
    expect(chatBannerOf(connectionOf({ state: 'rejected' }), undefined)).toEqual({
      kind: 'rejected',
    });
  });

  test('服务层：对话服务还在启动是启动中，别的原因是出了问题；没报这个服务当它好着', () => {
    const starting = connectionOf({
      services: { agents: { available: false, reason: 'starting' } },
    });
    expect(chatBannerOf(starting, undefined)).toEqual({ kind: 'starting' });
    const crashed = connectionOf({ services: { agents: { available: false, reason: 'crashed' } } });
    expect(chatBannerOf(crashed, undefined)).toEqual({ kind: 'unavailable' });
    expect(
      chatBannerOf(connectionOf({ services: {} }), conversationOf({ phase: 'live' })),
    ).toBeNull();
  });

  test('连接和服务都好时：对话不在了才有这一条；连不上时先说连不上', () => {
    expect(chatBannerOf(connectionOf(), conversationOf({ phase: 'missing' }))).toEqual({
      kind: 'missing',
    });
    expect(chatBannerOf(connectionOf(), conversationOf({ phase: 'draft' }))).toBeNull();
    expect(
      chatBannerOf(connectionOf({ state: 'offline' }), conversationOf({ phase: 'missing' })),
    ).toMatchObject({ kind: 'offline' });
  });
});
