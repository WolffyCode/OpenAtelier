import { shellStorageRules } from '@openatelier/protocol';
import { pageContractOf, type TabId } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/** 页签上的小提示：内容读不出来、回到了初始状态；或者内容这次没能存下来。 */
export type ContentNotice = 'reset' | 'snapshot-failed';

/** 内核的客户端存储 `openatelier.shell/storage`（需求 0273）：这一份只开存储此刻的状况。 */
export interface StorageApi {
  /** 此刻是不是只读（别的窗口在编辑、存储打不开）。 */
  isReadOnly(): boolean;
  /** 这份内容上的小提示；没有是 `undefined`。 */
  tabNotice(tabId: TabId): ContentNotice | undefined;
  /** 只读、小提示变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 客户端存储的契约。 */
export const storageContract = pageContractOf<StorageApi>(shellStorageRules);

/** 此刻是不是只读；变了就重画。 */
export function useIsReadOnly(storage: StorageApi): boolean {
  const subscribe = useCallback((listener: () => void) => storage.subscribe(listener), [storage]);
  return useSyncExternalStore(subscribe, () => storage.isReadOnly());
}

/** 这份内容上的小提示；变了就重画。 */
export function useContentNotice(storage: StorageApi, tabId: TabId): ContentNotice | undefined {
  const subscribe = useCallback((listener: () => void) => storage.subscribe(listener), [storage]);
  return useSyncExternalStore(subscribe, () => storage.tabNotice(tabId));
}
