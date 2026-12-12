import type { StorageApi } from '@openatelier/sdk';
import type { StorageSession } from '@openatelier/client-core';

/** 客户端存储服务 `openatelier.shell/storage` 的实现（需求 0273、0281）：转给内核的存储会话。 */
export function storageServiceOf(session: StorageSession): StorageApi {
  return {
    isReadOnly: () => session.isReadOnly(),
    subscribe: (listener) => session.subscribe(listener),
  };
}
