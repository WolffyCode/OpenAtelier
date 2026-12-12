import type { StorageApi } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/** 此刻是不是只读；变了就重画。 */
export function useIsReadOnly(storage: StorageApi): boolean {
  const subscribe = useCallback((listener: () => void) => storage.subscribe(listener), [storage]);
  return useSyncExternalStore(subscribe, () => storage.isReadOnly());
}
