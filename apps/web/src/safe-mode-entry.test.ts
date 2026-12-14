import type { HostConnectionInfo } from '@openatelier/sdk';
import type { SafeModeControl } from '@openatelier/workbench';
import { describe, expect, test, vi } from 'vitest';
import type { SafeModeBridge } from './desktop-bridge.ts';
import { followSafeModeHost, followSafeModeMenu, safeModeActionsOf } from './safe-mode-entry.ts';

function controlOf() {
  return {
    open: vi.fn<SafeModeControl['open']>(),
    noteLocalHost: vi.fn<SafeModeControl['noteLocalHost']>(),
    openSettings: vi.fn<SafeModeControl['openSettings']>(),
  };
}

function memorySession(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

/** 一台连上了的 host：本机还是远端、握手说是不是安全模式。 */
function hostOf(isLocal: boolean, safeMode: boolean | null): HostConnectionInfo {
  return {
    address: 'ws://127.0.0.1:1/ws',
    hostId: null,
    state: 'online',
    isLocal,
    nextRetryAt: null,
    hostEpoch: null,
    hostVersion: null,
    dataDirectory: null,
    hostName: null,
    services: {},
    plugins: null,
    pluginApi: null,
    safeMode,
    uiGroup: null,
    rejection: null,
  };
}

function hostsOf(initial: readonly HostConnectionInfo[]) {
  let list = initial;
  const listeners = new Set<() => void>();
  return {
    list: () => [...list],
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change(next: readonly HostConnectionInfo[]) {
      list = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe('页面入口的安全模式页（需求 0267）', () => {
  test('本机 host 以安全模式起的：记下、开安全模式页；远端 host 是安全模式不管', () => {
    const control = controlOf();
    const hosts = hostsOf([hostOf(false, true)]);
    followSafeModeHost(hosts, { control, session: memorySession() });
    expect(control.open).not.toHaveBeenCalled();
    hosts.change([hostOf(false, true), hostOf(true, true)]);
    expect(control.noteLocalHost).toHaveBeenLastCalledWith({ isSafeMode: true, uiGroup: null });
    expect(control.open).toHaveBeenCalledWith('safe-start');
  });

  test('这个窗口点过「进画布」：整页重载以后本机 host 还是安全模式也不再先出', () => {
    const session = memorySession();
    const actions = safeModeActionsOf({
      bridge: undefined,
      session,
      reloadPage: vi.fn<() => void>(),
      copyText: () => Promise.resolve(),
    });
    actions.onEnterCanvas();
    const control = controlOf();
    followSafeModeHost(hostsOf([hostOf(true, true)]), { control, session });
    expect(control.noteLocalHost).toHaveBeenCalledWith({ isSafeMode: true, uiGroup: null });
    expect(control.open).not.toHaveBeenCalled();
  });

  test('Mac 客户端菜单：「插件恢复…」开安全模式页、「设置…」走 ⌘, 那条路；重新启动、打开日志文件夹交回主进程', () => {
    const listeners: { open?: () => void; settings?: () => void } = {};
    const restart = vi.fn<(isSafeMode: boolean) => void>();
    const openLogFolder = vi.fn<() => void>();
    const bridge: SafeModeBridge = {
      onOpen: (listener) => {
        listeners.open = listener;
        return () => undefined;
      },
      onOpenSettings: (listener) => {
        listeners.settings = listener;
        return () => undefined;
      },
      restart,
      openLogFolder,
    };
    const control = controlOf();
    followSafeModeMenu(bridge, control);
    listeners.open?.();
    listeners.settings?.();
    expect(control.open).toHaveBeenCalledWith('requested');
    expect(control.openSettings).toHaveBeenCalledOnce();
    const actions = safeModeActionsOf({
      bridge,
      session: memorySession(),
      reloadPage: vi.fn<() => void>(),
      copyText: () => Promise.resolve(),
    });
    actions.desktop?.restart(true);
    actions.desktop?.openLogFolder();
    expect(restart).toHaveBeenCalledWith(true);
    expect(openLogFolder).toHaveBeenCalledOnce();
  });

  test('浏览器页面里没有桥：菜单什么都不接，没有重新启动和打开日志文件夹', () => {
    const control = controlOf();
    expect(() => followSafeModeMenu(undefined, control)()).not.toThrow();
    const actions = safeModeActionsOf({
      bridge: undefined,
      session: memorySession(),
      reloadPage: vi.fn<() => void>(),
      copyText: () => Promise.resolve(),
    });
    expect(actions.desktop).toBeUndefined();
  });
});
