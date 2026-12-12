import type { WindowApi } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/** 顶上红绿灯那一条此刻多高；变了就重画。 */
export function useControlsBand(windowService: WindowApi): number {
  const subscribe = useCallback(
    (listener: () => void) => windowService.subscribe(listener),
    [windowService],
  );
  return useSyncExternalStore(subscribe, () => windowService.controlsBand());
}
