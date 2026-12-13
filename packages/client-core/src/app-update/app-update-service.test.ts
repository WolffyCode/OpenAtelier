import type { AppUpdateState } from '@openatelier/protocol';
import { APP_UPDATE_NOT_CONNECTED } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT } from '../hosts/testing.ts';
import { WORKBENCH_STORAGE_VERSION } from '../storage/schema.ts';
import {
  appUpdateSignalOf,
  AppUpdateService,
  appUpdateViewOf,
  changesSince,
} from './app-update-service.ts';

const TOPIC = 'openatelier.shell/app-update.state';
const LOCAL_ENDPOINT = { ...TEST_ENDPOINT, address: 'ws://local.test/ws', isLocal: true };
const CURRENT = '0.3.0-beta';
const RELEASE = {
  version: '0.3.1-beta',
  size: 168_000_000,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [],
  canvasFormat: WORKBENCH_STORAGE_VERSION,
};

function stateOf(overrides: Partial<AppUpdateState> = {}): AppUpdateState {
  return { phase: 'idle', current: CURRENT, ...overrides };
}

function setup() {
  const testHosts = createTestHosts({ endpoint: LOCAL_ENDPOINT });
  const service = new AppUpdateService(testHosts.hosts);
  return { ...testHosts, service };
}

describe('按钮出不出、小圆点什么颜色（需求 0227）', () => {
  test('有新版本、正在下、下好了、刚更新完：主题色', () => {
    expect(appUpdateSignalOf(stateOf({ phase: 'available', release: RELEASE }))).toBe('info');
    expect(appUpdateSignalOf(stateOf({ phase: 'downloading', release: RELEASE }))).toBe('info');
    expect(appUpdateSignalOf(stateOf({ phase: 'ready', release: RELEASE }))).toBe('info');
    const installed = stateOf({
      lastResult: {
        format: 1,
        mode: 'install',
        outcome: 'installed',
        from: '0.2.9-beta',
        to: CURRENT,
        at: '2026-12-12T08:00:00Z',
      },
    });
    expect(appUpdateSignalOf(installed)).toBe('info');
  });

  test('出错、位置不对、被撤回、换包没成、一次性提示：警告色，压过主题色', () => {
    expect(appUpdateSignalOf(stateOf({ phase: 'failed', problem: '网络不通' }))).toBe('warning');
    expect(appUpdateSignalOf(stateOf({ phase: 'blocked', blockedBy: 'translocated' }))).toBe(
      'warning',
    );
    expect(appUpdateSignalOf(stateOf({ withdrawnCurrent: { reason: '会清空画布' } }))).toBe(
      'warning',
    );
    expect(
      appUpdateSignalOf(stateOf({ phase: 'available', release: RELEASE, notice: '被撤回' })),
    ).toBe('warning');
    const rolledBack = stateOf({
      lastResult: {
        format: 1,
        mode: 'install',
        outcome: 'rolled-back',
        from: CURRENT,
        to: '0.3.1-beta',
        reason: '0.3.1-beta 没能起来，已回到 0.3.0-beta',
        at: '2026-12-12T08:00:00Z',
      },
    });
    expect(appUpdateSignalOf(rolledBack)).toBe('warning');
  });

  test('空闲、正在查、已是最新、不查、还没连上：不出', () => {
    for (const phase of ['idle', 'checking', 'upToDate'] as const) {
      expect(appUpdateSignalOf(stateOf({ phase }))).toBe('none');
    }
    expect(appUpdateSignalOf(stateOf({ phase: 'disabled', problem: '开发版不检查更新' }))).toBe(
      'none',
    );
    expect(appUpdateSignalOf(undefined)).toBe('none');
  });
});

describe('确认卡要的', () => {
  test('更新内容只列现在用的这一版之后的；版本号认不出的不列', () => {
    const changes = [
      { version: '0.3.1-beta', title: 'fix: 新的', commit: 'aaaaaaaa' },
      { version: '0.3.0-beta', title: 'feat: 已经有了', commit: 'bbbbbbbb' },
      { version: 'not-a-version', title: '坏的', commit: 'cccccccc' },
    ];

    expect(changesSince(CURRENT, changes).map((change) => change.title)).toEqual(['fix: 新的']);
  });

  test('换过去画布会不会清空（需求 0291）：格式号跟这个客户端的不一样才清空；没有那一版是假', () => {
    const otherFormat = WORKBENCH_STORAGE_VERSION + 1;
    const same = appUpdateViewOf(
      stateOf({
        phase: 'ready',
        release: RELEASE,
        previous: { version: '0.2.9-beta', canvasFormat: WORKBENCH_STORAGE_VERSION },
      }),
    );
    expect(same).toMatchObject({
      isCanvasClearedByInstall: false,
      isCanvasClearedBySwapBack: false,
    });
    const changed = appUpdateViewOf(
      stateOf({
        phase: 'ready',
        release: { ...RELEASE, canvasFormat: otherFormat },
        previous: { version: '0.2.9-beta', canvasFormat: otherFormat },
      }),
    );
    expect(changed).toMatchObject({
      isCanvasClearedByInstall: true,
      isCanvasClearedBySwapBack: true,
    });
    expect(appUpdateViewOf(stateOf())).toMatchObject({
      isCanvasClearedByInstall: false,
      isCanvasClearedBySwapBack: false,
    });
  });
});

describe('跟着本机 host', () => {
  test('连上以后订状态：开场、每次推送都换成整份，并通知', async () => {
    const { service, peer } = setup();
    const listener = vi.fn<() => void>();
    service.subscribe(listener);
    expect(service.current()).toBe(APP_UPDATE_NOT_CONNECTED);

    peer.accept();
    await settle();
    peer.open(TOPIC, { data: stateOf(), epoch: 'boot-1', seq: 0 });
    expect(service.current()).toMatchObject({ state: stateOf(), signal: 'none' });
    const available = stateOf({ phase: 'available', release: RELEASE });
    peer.event(TOPIC, { epoch: 'boot-1', data: available, prevSeq: 0, seq: 1 });

    expect(service.current()).toMatchObject({ state: available, signal: 'info' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('方法发给本机 host；还没连上时 UNAVAILABLE', async () => {
    const { service, peer } = setup();
    await expect(service.check(true)).rejects.toMatchObject({ code: 'UNAVAILABLE' });

    peer.accept();
    await settle();
    const checking = service.check(true);
    await settle();
    expect(peer.reply('openatelier.shell/app-update.check', { output: {} }).input).toEqual({
      isManual: true,
    });
    await expect(checking).resolves.toBeUndefined();
    const skipping = service.skip('0.3.1-beta');
    await settle();
    expect(peer.reply('openatelier.shell/app-update.skip', { output: {} }).input).toEqual({
      version: '0.3.1-beta',
    });
    await expect(skipping).resolves.toBeUndefined();
  });

  test('撤掉以后订阅也撤了，不再通知', async () => {
    const { service, peer } = setup();
    const listener = vi.fn<() => void>();
    service.subscribe(listener);
    peer.accept();
    await settle();
    service.close();

    expect(() =>
      peer.open(TOPIC, {
        data: stateOf({ phase: 'available', release: RELEASE }),
        epoch: 'b',
        seq: 0,
      }),
    ).toThrow(`没有开着的 ${TOPIC} 订阅`);
    expect(listener).not.toHaveBeenCalled();
  });
});
