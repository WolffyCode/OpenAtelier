import { shellStorageRules } from '@openatelier/protocol';
import { pageContractOf } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * 内核的客户端存储 `openatelier.shell/storage`（需求 0273）：这一份只开存储此刻的状况。页签上的小提示是画布的改动追踪算的，
 * 跟着画布那一半走（需求 0281）。
 */
export interface StorageApi {
  /** 此刻是不是只读（别的窗口在编辑、存储打不开）。 */
  isReadOnly(): boolean;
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
