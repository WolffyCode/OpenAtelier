import {
  APP_UPDATE_NOT_CONNECTED,
  appUpdateSignalOf,
  type AppUpdateView,
} from '@openatelier/client-core';
import type { AppUpdateState } from '@openatelier/protocol';
import { vi, type Mock } from 'vitest';
import type { AppUpdateActions, AppUpdateCalls, AppUpdateEntry } from './app-update-context.ts';

type CalledMethod = Exclude<keyof AppUpdateCalls, 'current' | 'subscribe'>;

/** 测试用的软件更新入口：状态由用例 `show` 进去，方法、主进程的几样和菜单的「检查更新…」都记下调用。 */
export interface FakeAppUpdate {
  readonly entry: AppUpdateEntry;
  readonly service: { readonly [Name in CalledMethod]: Mock<AppUpdateCalls[Name]> };
  readonly actions: { readonly [Name in keyof AppUpdateActions]: Mock<AppUpdateActions[Name]> };
  /** 换成这份状态并通知（React 外面调要包 act）。 */
  readonly show: (state: AppUpdateState) => void;
  /** 应用菜单点了「检查更新…」。 */
  readonly requestOpen: () => void;
}

/** 建一个测试用的入口；`hasActions` 为假时当浏览器页面，没有主进程。 */
export function createFakeAppUpdate(
  options: { readonly hasActions?: boolean } = {},
): FakeAppUpdate {
  let view: AppUpdateView = APP_UPDATE_NOT_CONNECTED;
  const listeners = new Set<() => void>();
  const openListeners = new Set<() => void>();
  const service = {
    check: vi.fn<AppUpdateCalls['check']>(() => Promise.resolve()),
    download: vi.fn<AppUpdateCalls['download']>(() => Promise.resolve()),
    cancelDownload: vi.fn<AppUpdateCalls['cancelDownload']>(() => Promise.resolve()),
    retry: vi.fn<AppUpdateCalls['retry']>(() => Promise.resolve()),
    skip: vi.fn<AppUpdateCalls['skip']>(() => Promise.resolve()),
    dismiss: vi.fn<AppUpdateCalls['dismiss']>(() => Promise.resolve()),
  };
  const actions = {
    install: vi.fn<AppUpdateActions['install']>(() => Promise.resolve(undefined)),
    swapBack: vi.fn<AppUpdateActions['swapBack']>(() => Promise.resolve(undefined)),
    revealApp: vi.fn<AppUpdateActions['revealApp']>(),
    openReleasesPage: vi.fn<AppUpdateActions['openReleasesPage']>(),
  };
  const entry: AppUpdateEntry = {
    service: {
      ...service,
      current: () => view,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    actions: options.hasActions === false ? undefined : actions,
    onOpenRequest: (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
  };
  return {
    entry,
    service,
    actions,
    show: (state) => {
      view = { state, signal: appUpdateSignalOf(state) };
      for (const listener of listeners) {
        listener();
      }
    },
    requestOpen: () => {
      for (const listener of openListeners) {
        listener();
      }
    },
  };
}
