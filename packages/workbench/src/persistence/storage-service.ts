import type { WorkbenchPersistence } from '@openatelier/client-core';
import type { StorageApi } from '@openatelier/ui';

/** 客户端存储服务 `openatelier.shell/storage` 的实现（需求 0273）：转给工作台的存储会话。 */
export function storageServiceOf(persistence: WorkbenchPersistence): StorageApi {
  return {
    isReadOnly: () => persistence.getStatus().mode === 'read-only',
    tabNotice: (tabId) => persistence.tabNotice(tabId),
    subscribe: (listener) => persistence.subscribe(listener),
  };
}
