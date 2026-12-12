import type { AvoidApi, AvoidArea } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/** 读避让区里的一部分；它变了就重画。`select` 要回不变的值（某一项本身、算出来的数），别每次新建对象。 */
export function useAvoid<Selected>(
  avoid: AvoidApi,
  select: (area: AvoidArea) => Selected,
): Selected {
  const subscribe = useCallback((listener: () => void) => avoid.subscribe(listener), [avoid]);
  return useSyncExternalStore(subscribe, () => select(avoid.current()));
}
