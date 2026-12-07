import type { CachedState, StateCache, StateCacheKey } from '@openatelier/client-core';
import { hostIdSchema } from '@openatelier/sdk';
import { withoutFailing } from './without-failing.ts';

const KEY_PREFIX = 'openatelier:state';
const LAST_HOST_KEY = 'openatelier:state:last-host';

function keyOf({ hostId, pluginId, name }: StateCacheKey): string {
  // 三段拼成一个 JSON 数组：插件 id、状态名里以后出现什么字符都不会跟别的键撞
  return `${KEY_PREFIX}:${JSON.stringify([hostId, pluginId, name])}`;
}

/**
 * 上次从 host 拿到的状态留在 `localStorage`（需求 0110）：`get` 要在画出界面之前同步读到，IndexedDB 只能异步读。
 * 按 host、插件、状态名分开存，另外记着上次跟着的本机 host。Mac 客户端一份，每个浏览器页面来源一份。
 */
export function createStateCache(): StateCache {
  return {
    lastHostId: () => {
      const stored = withoutFailing(() => localStorage.getItem(LAST_HOST_KEY));
      const parsed = stored === undefined ? undefined : hostIdSchema.safeParse(stored);
      return parsed?.success ? parsed.data : undefined;
    },
    setLastHostId: (hostId) => {
      withoutFailing(() => localStorage.setItem(LAST_HOST_KEY, hostId));
    },
    read: (key) => {
      const stored = withoutFailing(() => localStorage.getItem(keyOf(key)));
      const isMissing = stored === undefined || stored === null;
      return isMissing ? undefined : withoutFailing(() => JSON.parse(stored));
    },
    write: (key, record: CachedState) => {
      const text = JSON.stringify(record);
      withoutFailing(() => localStorage.setItem(keyOf(key), text));
    },
  };
}
