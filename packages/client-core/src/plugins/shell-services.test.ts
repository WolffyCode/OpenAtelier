// 页面侧服务的门面状态（需求 0269）：担角色的契约（设置入口）没有提供方时，那个角色还在起是 starting，起完了还没人提供是 missing
import { settingsEntryContract, createChangeNotifier, type UiRole } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { expect, test, vi } from 'vitest';
import { ShellServices } from './shell-services.ts';
import type { UiRoleStates } from './ui-group.ts';

function settableRoles(starting: readonly UiRole[]) {
  const startingRoles = new Set(starting);
  const changes = createChangeNotifier();
  const roles: UiRoleStates = {
    isStarting: (role) => startingRoles.has(role),
    subscribe: (listener) => changes.subscribe(listener),
  };
  const settle = (role: UiRole): void => {
    startingRoles.delete(role);
    changes.notify();
  };
  return { roles, settle };
}

function unusedSettingsEntry(): never {
  throw new Error('这条测试不调它');
}

test('设置还在起：门面是 starting；起完了还没人提供变成 missing，订状态的收到一次', () => {
  const { roles, settle } = settableRoles(['settings']);
  const facade = new ShellServices(new RootContext(), roles).kernelFacade(settingsEntryContract);
  const listener = vi.fn<(state: string) => void>();
  facade.onStatus((status) => listener(status.state));
  expect(facade.status().state).toBe('starting');
  settle('settings');
  expect(facade.status().state).toBe('missing');
  expect(listener.mock.calls).toEqual([['missing']]);
});

test('设置起好、提供了：门面是 online，角色那边再变也不再通知', () => {
  const { roles, settle } = settableRoles(['settings']);
  const shell = new ShellServices(new RootContext(), roles);
  const facade = shell.kernelFacade(settingsEntryContract);
  const listener = vi.fn<(state: string) => void>();
  facade.onStatus((status) => listener(status.state));
  shell.providePlugin(settingsEntryContract, {
    isOpen: () => false,
    subscribe: () => () => undefined,
    toggle: unusedSettingsEntry,
    close: unusedSettingsEntry,
    badge: () => null,
    subscribeBadge: () => () => undefined,
    openPlugins: unusedSettingsEntry,
    openPluginDetail: unusedSettingsEntry,
    installPlugin: unusedSettingsEntry,
    reportAnchor: unusedSettingsEntry,
  });
  settle('settings');
  expect(facade.status().state).toBe('online');
  expect(listener.mock.calls).toEqual([['online']]);
});

test('不给角色状态（内核自己的测试、没有版本组）：没人提供就是 missing', () => {
  const facade = new ShellServices(new RootContext()).kernelFacade(settingsEntryContract);
  expect(facade.status().state).toBe('missing');
});
