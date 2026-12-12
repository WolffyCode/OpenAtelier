import type { PluginId } from '@openatelier/protocol';

/**
 * 插件经 `ctx.testing` 交上来的测试接口（需求 0284）：按插件 id 记着，测试钩子挂成 `openatelierTest.plugins`，testkit/page 的夹具
 * 按 id 取。只有开发模式、测试构建的页面入口和单测夹具建它；正式构建不建，加载器就给插件 `undefined`。
 */
export interface PluginTestApis {
  /**
   * 记下一个插件交的接口；回撤掉的函数（已经被换掉的不撤别人的）。
   * @throws 这个插件已经交着一份时
   */
  expose(pluginId: PluginId, api: object): () => void;
  /** 此刻交着的，按插件 id。 */
  current(): Readonly<Record<string, object>>;
}

/** 建一张空的测试接口表。 */
export function createPluginTestApis(): PluginTestApis {
  const apis = new Map<string, object>();
  return {
    expose: (pluginId, api) => {
      if (apis.has(pluginId)) {
        throw new Error(`插件 ${pluginId} 已经交着测试接口了：先撤再交`);
      }
      apis.set(pluginId, api);
      return () => {
        if (apis.get(pluginId) === api) {
          apis.delete(pluginId);
        }
      };
    },
    current: () => Object.fromEntries(apis),
  };
}
