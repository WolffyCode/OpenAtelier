// 经设置入口做事（需求 0269）：把齿轮的框报给设置入口，提供方不在时不调门面（一调就抛），来了补报最后一次；设置还在起时先等它
import type { ServiceStatus } from '@openatelier/protocol';
import { expect, test, vi } from 'vitest';
import type { PageFacade } from './page-contract.ts';
import {
  isWaitingForSettings,
  settingsAnchorReporter,
  subscribeSettingsWaiting,
  withSettingsOrSafeMode,
} from './settings-entry-access.ts';
import type { SafeModeApi } from './shell-facades.ts';
import type { SettingsEntryApi } from './shell-page-services.ts';

const BOX = { x: 10, y: 20, width: 30, height: 30 };

function unused(): never {
  throw new Error('这条测试用不到');
}

function fakeEntry(initial: ServiceStatus) {
  let status = initial;
  const statusListeners = new Set<(status: ServiceStatus) => void>();
  const reportAnchor = vi.fn<SettingsEntryApi['reportAnchor']>(() => {
    if (status.state !== 'online') {
      throw new Error('UNAVAILABLE：设置入口没人提供');
    }
  });
  const entry: PageFacade<SettingsEntryApi> = {
    isOpen: unused,
    subscribe: unused,
    toggle: unused,
    close: unused,
    badge: unused,
    subscribeBadge: unused,
    openPlugins: unused,
    openPluginDetail: unused,
    installPlugin: unused,
    reportAnchor,
    status: () => status,
    onStatus: (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
  };
  const changeStatus = (next: ServiceStatus): void => {
    status = next;
    statusListeners.forEach((listener) => listener(next));
  };
  return { entry, reportAnchor, changeStatus };
}

test('提供方不在时只记着、不调门面；来了补报最后一次', () => {
  const { entry, reportAnchor, changeStatus } = fakeEntry({ state: 'missing', reason: '还没起来' });
  const reporter = settingsAnchorReporter(entry);
  reporter.report(BOX);
  expect(reportAnchor).not.toHaveBeenCalled();
  changeStatus({ state: 'online' });
  expect(reportAnchor).toHaveBeenLastCalledWith(BOX);
  reporter.report(null);
  expect(reportAnchor).toHaveBeenLastCalledWith(null);
});

test('停了以后提供方来去不再补报', () => {
  const { entry, reportAnchor, changeStatus } = fakeEntry({ state: 'online' });
  const reporter = settingsAnchorReporter(entry);
  reporter.report(BOX);
  reporter.stop();
  changeStatus({ state: 'missing', reason: '停了' });
  changeStatus({ state: 'online' });
  expect(reportAnchor).toHaveBeenCalledTimes(1);
});

function recordingSafeMode() {
  const open = vi.fn<SafeModeApi['open']>();
  const safeMode: SafeModeApi = { open };
  return { safeMode, open };
}

test('设置还在起：先不开安全模式页，等它起来再做；等的时候再点不另排', async () => {
  const { entry, changeStatus } = fakeEntry({ state: 'starting' });
  const { safeMode, open } = recordingSafeMode();
  const act = vi.fn<(online: PageFacade<SettingsEntryApi>) => void>();
  const first = withSettingsOrSafeMode(entry, safeMode, act);
  const second = withSettingsOrSafeMode(entry, safeMode, act);
  expect(act).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  changeStatus({ state: 'online' });
  await Promise.all([first, second]);
  expect(act).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
});

test('等的时候来了另一件事：取代前一个，起来以后只做最后那件（一审 S3：先按 ⌘, 再点「看详情」，开到详情）', async () => {
  const { entry, changeStatus } = fakeEntry({ state: 'starting' });
  const { safeMode } = recordingSafeMode();
  const done: string[] = [];
  const first = withSettingsOrSafeMode(entry, safeMode, () => done.push('toggle'));
  const second = withSettingsOrSafeMode(entry, safeMode, () => done.push('detail'));
  changeStatus({ state: 'online' });
  await Promise.all([first, second]);
  expect(done).toEqual(['detail']);
});

test('在不在等：开始等、等完了都通知，谁发起的都一样（一审 S4：⌘, 等的时候齿轮也显按下）', async () => {
  const { entry, changeStatus } = fakeEntry({ state: 'starting' });
  const { safeMode } = recordingSafeMode();
  const seen: boolean[] = [];
  subscribeSettingsWaiting(entry, () => seen.push(isWaitingForSettings(entry)));
  const waiting = withSettingsOrSafeMode(entry, safeMode, () => undefined);
  expect(isWaitingForSettings(entry)).toBe(true);
  changeStatus({ state: 'online' });
  await waiting;
  expect(seen).toEqual([true, false]);
});

test('设置还在起、最后起不来：开安全模式页，不做那件事', async () => {
  const { entry, changeStatus } = fakeEntry({ state: 'starting' });
  const { safeMode, open } = recordingSafeMode();
  const act = vi.fn<(online: PageFacade<SettingsEntryApi>) => void>();
  const waiting = withSettingsOrSafeMode(entry, safeMode, act);
  changeStatus({ state: 'missing', reason: '起不来' });
  await waiting;
  expect(open).toHaveBeenCalledWith('settings-missing');
  expect(act).not.toHaveBeenCalled();
});

test('在线马上做；没人提供、也不在起马上开安全模式页', async () => {
  const online = fakeEntry({ state: 'online' });
  const missing = fakeEntry({ state: 'missing', reason: '没有' });
  const { safeMode, open } = recordingSafeMode();
  const act = vi.fn<(online: PageFacade<SettingsEntryApi>) => void>();
  await withSettingsOrSafeMode(online.entry, safeMode, act);
  expect(act).toHaveBeenCalledOnce();
  await withSettingsOrSafeMode(missing.entry, safeMode, act);
  expect(open).toHaveBeenCalledOnce();
  expect(act).toHaveBeenCalledOnce();
});
