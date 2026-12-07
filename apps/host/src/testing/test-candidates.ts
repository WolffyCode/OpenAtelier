// 测试入口自己拼的插件（需求 0107）：契约测试的示例插件、端到端的假对话插件不在仓库的出厂清单里，测试入口把它们
// 当成 system 角色的出厂插件交给 host，provides 写明它们提供的短名服务，id 和服务名都跟原来一样；插件机制的契约测试
// 还拼几个故意写坏的第三方插件
import type { PluginCandidate } from '@openatelier/host-core';
import {
  PLUGIN_API_LEVEL,
  PLUGIN_MANIFEST_FORMAT,
  readPluginManifest,
  type DisplayText,
} from '@openatelier/sdk';

/** 一个测试用的插件：它是谁、后台半的模块；当出厂插件装时给它能提供的短名服务。 */
export interface TestPlugin {
  readonly id: string;
  readonly name: DisplayText;
  readonly module: unknown;
  /** 给了就当 system 角色的出厂插件装，能提供这些短名服务；不给就当第三方插件装。 */
  readonly provides?: readonly string[];
}

/** 把测试用的插件拼成候选：只有后台半，版本 0.0.0，要当前这一级插件接口。 */
export function testCandidate(plugin: TestPlugin): PluginCandidate {
  const { id, module, provides } = plugin;
  return {
    id,
    reading: readPluginManifest({
      formatVersion: PLUGIN_MANIFEST_FORMAT,
      id,
      version: '0.0.0',
      name: plugin.name,
      engines: { api: PLUGIN_API_LEVEL },
    }),
    bundled:
      provides === undefined
        ? undefined
        : { id, role: 'system', update: 'with-app', provides: [...provides] },
    hasClient: false,
    loadHost: async () => module,
  };
}
