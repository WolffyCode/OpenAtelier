import type { AppUpdateApi, AppUpdateView } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/** 软件更新此刻的样子（需求 0291）：该不该提醒、状态；变了就重画。 */
export function useAppUpdateView(
  appUpdate: Pick<AppUpdateApi, 'view' | 'subscribe'>,
): AppUpdateView {
  const subscribe = useCallback(
    (listener: () => void) => appUpdate.subscribe(listener),
    [appUpdate],
  );
  return useSyncExternalStore(subscribe, () => appUpdate.view());
}
