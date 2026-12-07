import type { HostConnectionInfo } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { HOST } from './test-agents.ts';
import { backendOf } from './tree-backend.ts';

const RETRY_AT = 1_765_000_000_000;

function localHost(patch: Partial<HostConnectionInfo>): HostConnectionInfo {
  return {
    address: 'ws://local/ws',
    hostId: HOST,
    state: 'online',
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: null,
    hostVersion: null,
    services: {},
    plugins: null,
    pluginApi: null,
    safeMode: null,
    rejection: null,
    ...patch,
  };
}

describe('树顶上的后台状态', () => {
  test('还没连上过本机 host：启动中', () => {
    expect(backendOf(undefined, false)).toEqual({ phase: 'starting' });
    expect(backendOf(localHost({ hostId: null, state: 'connecting' }), false)).toEqual({
      phase: 'starting',
    });
  });

  test('连着，但对话服务还在启动、或者对话列表还没到：启动中', () => {
    const agentsStarting = { agents: { available: false, reason: 'starting' as const } };
    expect(backendOf(localHost({ services: agentsStarting }), true)).toEqual({ phase: 'starting' });
    expect(backendOf(localHost({}), false)).toEqual({ phase: 'starting' });
  });

  test('连着、列表到了：正常', () => {
    expect(backendOf(localHost({ services: { agents: { available: true } } }), true)).toEqual({
      phase: 'online',
    });
  });

  test('断了等重连：连不上，带下一次重试的时刻', () => {
    expect(backendOf(localHost({ state: 'offline', nextRetryAt: RETRY_AT }), true)).toEqual({
      phase: 'offline',
      retryAt: RETRY_AT,
    });
  });

  test('连上过以后正在重连、被拒、对话服务崩了：连不上，不倒数', () => {
    const offlineWithoutCountdown = { phase: 'offline', retryAt: null };
    expect(backendOf(localHost({ state: 'connecting' }), true)).toEqual(offlineWithoutCountdown);
    expect(backendOf(localHost({ state: 'rejected', rejection: 'bad-credential' }), true)).toEqual(
      offlineWithoutCountdown,
    );
    const agentsCrashed = { agents: { available: false, reason: 'crashed' as const } };
    expect(backendOf(localHost({ services: agentsCrashed }), false)).toEqual(
      offlineWithoutCountdown,
    );
  });
});
