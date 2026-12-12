import type { PersistenceStatus } from '@openatelier/client-core';
import { useCallback, useSyncExternalStore } from 'react';
import { useWorkbench } from './workbench-context.ts';

/** 存储会话现在的状况（能编辑还是只读、写入有没有问题）；变了就重画。内核的存储提示条用。 */
export function usePersistenceStatus(): PersistenceStatus {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.persistence.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.persistence.getStatus());
}
