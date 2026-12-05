import type { HostPlugin } from '@openatelier/host-core';

/**
 * 内置插件的后台半，按顺序装、倒着停。插件装载机制做好之前一律在这里静态装配；内部引擎插件以后接在这里。
 */
export const BUILTIN_PLUGINS: readonly HostPlugin[] = [];
