// 把齿轮的框报给设置入口（需求 0269）：提供方不在时不调门面（一调就抛），来了补报最后一次
import type { ServiceStatus } from '@openatelier/protocol';
import { expect, test, vi } from 'vitest';
import type { PageFacade } from './page-contract.ts';
import { settingsAnchorReporter } from './settings-entry-access.ts';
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
