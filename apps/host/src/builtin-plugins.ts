import type { HostPlugin } from '@openatelier/host-core';
import { createEnginePlugin } from '@openatelier/plugin-engine/host';
import type { HostEnvironment } from './environment.ts';

/**
 * 内置插件的后台半，按顺序装、倒着停。插件装载机制做好之前一律在这里静态装配。
 * 内部引擎的数据放在 host 的数据目录下；引擎进程的环境变量从 host 自己的起算（不用的 `OPENATELIER_*` 已经删掉了）。
 */
export function builtinPlugins(environment: HostEnvironment): readonly HostPlugin[] {
  return [createEnginePlugin({ openatelierHome: environment.home })];
}
