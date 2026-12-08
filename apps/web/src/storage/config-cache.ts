import type { ConfigCache } from '@openatelier/client-core';

import { withoutFailing } from './without-failing.ts';

const KEY_PREFIX = 'openatelier:config:';

/**
 * 上次的配置留在 `localStorage`（需求 0050）：启动时要在画出界面之前同步读到，IndexedDB 只能异步读。
 * Mac 客户端一份，每个浏览器页面来源一份。
 */
export function createConfigCache(): ConfigCache {
  return {
    read: (category) =>
      withoutFailing((): unknown => {
        const stored = localStorage.getItem(`${KEY_PREFIX}${category}`);
        return stored === null ? undefined : JSON.parse(stored);
      }),
    write: (category, values) => {
      withoutFailing(() =>
        localStorage.setItem(`${KEY_PREFIX}${category}`, JSON.stringify(values)),
      );
    },
  };
}
