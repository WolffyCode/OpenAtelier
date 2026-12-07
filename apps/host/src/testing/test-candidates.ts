// 测试入口自己拼的出厂插件（需求 0107）：契约测试的示例插件、端到端的假对话插件不在仓库的出厂清单里，测试入口把它们
// 当成 system 角色的出厂插件交给 host，provides 写明它们提供的短名服务；id 和服务名都跟原来一样
import type { PluginCandidate } from '@openatelier/host-core';
import {
  PLUGIN_API_LEVEL,
  PLUGIN_MANIFEST_FORMAT,
  readPluginManifest,
  type DisplayText,
} from '@openatelier/sdk';

/** 一个测试用的出厂插件：它是谁、提供哪些短名服务、后台半的模块。 */
export interface TestBundledPlugin {
  readonly id: string;
  readonly name: DisplayText;
  readonly provides: readonly string[];
  readonly module: unknown;
}

/** 把测试用的插件拼成候选：只有后台半，版本 0.0.0，要当前这一级插件接口。 */
export function testBundledCandidate(plugin: TestBundledPlugin): PluginCandidate {
  const { id, module } = plugin;
  return {
    id,
    reading: readPluginManifest({
      formatVersion: PLUGIN_MANIFEST_FORMAT,
      id,
      version: '0.0.0',
      name: plugin.name,
      engines: { api: PLUGIN_API_LEVEL },
    }),
    bundled: { id, role: 'system', update: 'with-app', provides: [...plugin.provides] },
    hasClient: false,
    loadHost: async () => module,
  };
}
