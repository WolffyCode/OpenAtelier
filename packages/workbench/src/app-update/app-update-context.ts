import type { AppUpdateService, AppUpdateView } from '@openatelier/client-core';
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

/**
 * 浮岛上的软件更新入口要用的东西（需求 0227）：状态从 client-core 的 {@link AppUpdateService} 来；装、回到上一个版本、
 * 在访达里显示、打开 release 页面只有 Mac 客户端的主进程做得了，经 preload 交进来（浏览器页面里没有）；应用菜单的
 * 「检查更新…」要打开更新面板，也经 preload 通知。入口（apps/web）建好交给工作台，工作台只管画。
 */

/** 装不了、退不回的原因，给人看的一句话。 */
export interface InstallRefusal {
  readonly reason: string;
}

/** Mac 客户端主进程才做得了的（需求 0226、0227）。 */
export interface AppUpdateActions {
  /** 装已下好的这一版：装得了应用就退出，这次调用不再有回音；装不了回原因。 */
  install(version: string): Promise<InstallRefusal | undefined>;
  /** 回到上一个版本：同上。 */
  swapBack(): Promise<InstallRefusal | undefined>;
  /** 在访达里显示运行中的应用（没拖进「应用程序」时让人拖）。 */
  revealApp(): void;
  /** 在浏览器里打开 GitHub 的 release 页面（写不进「应用程序」、没有上一个版本时去手动下载）。 */
  openReleasesPage(): void;
}

/** 浮岛要用的那几样：此刻的状态、变了通知，和检查、下载这几个方法。 */
export type AppUpdateCalls = Pick<
  AppUpdateService,
  'current' | 'subscribe' | 'check' | 'download' | 'cancelDownload' | 'retry' | 'skip' | 'dismiss'
>;

/** 工作台的软件更新入口。 */
export interface AppUpdateEntry {
  readonly service: AppUpdateCalls;
  /** 浏览器页面里没有：确认以后写「只能在 Mac 客户端里装」。 */
  readonly actions: AppUpdateActions | undefined;
  /** 应用菜单要打开更新面板时调 `listener`；返回取消的函数。浏览器页面里没有。 */
  readonly onOpenRequest: ((listener: () => void) => () => void) | undefined;
}

export const AppUpdateContext = createContext<AppUpdateEntry | undefined>(undefined);

/** 入口没交进来（测试、没有本机 host 的场合）：浮岛上没有更新按钮。 */
export function useAppUpdateEntry(): AppUpdateEntry | undefined {
  return useContext(AppUpdateContext);
}

const NOTHING_TO_SUBSCRIBE = (): (() => void) => () => undefined;
const NOT_CONNECTED: AppUpdateView = { state: undefined, signal: 'none' };

/** 软件更新此刻的样子，变了就重画。 */
export function useAppUpdateView(entry: AppUpdateEntry | undefined): AppUpdateView {
  const service = entry?.service;
  // 同一个入口每次画都用同一个订阅函数，不然 React 每画一次都退订再订
  const subscribe = useCallback(
    (listener: () => void) =>
      service === undefined ? NOTHING_TO_SUBSCRIBE() : service.subscribe(listener),
    [service],
  );
  return useSyncExternalStore(subscribe, () => service?.current() ?? NOT_CONNECTED);
}
