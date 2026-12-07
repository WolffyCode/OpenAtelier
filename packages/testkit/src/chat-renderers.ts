import {
  ChatRendererRegistryService,
  createClientRoot,
  createTestLocalHost,
  InstalledPluginsService,
  PluginRoster,
  TEST_APP,
  testHostReport,
} from '@openatelier/client-core';
import type { ChatRendererRegistry } from '@openatelier/sdk';
import { installTestPlugins, type TestPlugin } from './test-plugins.ts';

/** {@link createTestChatRenderers} 建出来的东西。 */
export interface TestChatRenderers {
  /** 真实的渲染器登记表：跟页面上用的是同一份实现。 */
  readonly registry: ChatRendererRegistry;
  /**
   * 照清单把一个插件装上（跟页面上一样经加载器：按清单起名、挂身份），等它的 `apply` 跑完；返回卸掉它的函数（登记跟着撤掉）。
   * @throws 插件没起来时（清单写错、`apply` 抛错），带上诊断
   */
  install(plugin: TestPlugin): Promise<() => Promise<void>>;
}

/**
 * 在一个独立的根上下文里建一份渲染器登记表，给插件作者测自己的渲染器：装上插件、开渲染范围、看排在哪、
 * 配合 `@openatelier/ui` 的渲染槽画出来。
 */
export function createTestChatRenderers(): TestChatRenderers {
  const root = createClientRoot();
  const roster = new PluginRoster();
  const registry = new ChatRendererRegistryService(root, roster);
  const host = createTestLocalHost();
  const plugins = new InstalledPluginsService(root, { roster, app: TEST_APP, hosts: host.hosts });
  return {
    registry,
    async install(plugin) {
      const ids = await installTestPlugins(plugins, [plugin]);
      // 卸掉就是让假本机 host 报它们停用，页面把前端半停掉，登记跟着撤掉（需求 0111）
      return async () => {
        host.report(ids.map((id) => testHostReport(id, 'disabled', plugin.role)));
        await plugins.whenReconciled();
      };
    },
  };
}
