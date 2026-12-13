import type { AppUpdateEntry } from '@openatelier/client-core';
import { APP_UPDATE_NOT_CONNECTED, type AppUpdateView } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import { useWorkbench } from '../workbench-context.ts';

// 浮岛和安全模式页上的软件更新（需求 0227、0291）：入口由页面入口交给运行时，页面侧门面 `client-app-update` 读的也是这一份，
// 工作台只管画

/** 运行时里的软件更新入口；没交进来（测试、没有本机 host 的场合）时浮岛上没有更新按钮。 */
export function useAppUpdateEntry(): AppUpdateEntry | undefined {
  return useWorkbench().runtime.appUpdate;
}

const NOTHING_TO_SUBSCRIBE = (): (() => void) => () => undefined;

/** 软件更新此刻的样子，变了就重画。 */
export function useAppUpdateView(entry: AppUpdateEntry | undefined): AppUpdateView {
  const service = entry?.service;
  // 同一个入口每次画都用同一个订阅函数，不然 React 每画一次都退订再订
  const subscribe = useCallback(
    (listener: () => void) =>
      service === undefined ? NOTHING_TO_SUBSCRIBE() : service.subscribe(listener),
    [service],
  );
  return useSyncExternalStore(subscribe, () => service?.current() ?? APP_UPDATE_NOT_CONNECTED);
}
