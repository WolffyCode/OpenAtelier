import {
  CardTypeRegistryService,
  ChatRendererRegistryService,
  ComponentRegistryService,
  createClientRoot,
  createTestLocalHost,
  InstalledPluginsService,
  PluginRoster,
  TEST_APP,
  testHostReport,
} from '@openatelier/client-core';
import type { CardTypeRegistry, ChatRendererRegistry, ComponentRegistry } from '@openatelier/sdk';
import { provideTestServices, type TestServices } from './test-model.ts';
import { installTestPlugins, type TestPlugin } from './test-plugins.ts';

/** {@link createTestChatRenderers} 建出来的东西。 */
export interface TestChatRenderers {
  /** 真实的渲染器登记表：跟页面上用的是同一份实现。 */
  readonly registry: ChatRendererRegistry;
  /** 真实的组件登记表：入口同时登记卡片的插件也能原样装，加载器照样核对清单声明的组件。 */
  readonly components: ComponentRegistry;
  /** 真实的卡片类型登记表。 */
  readonly cardTypes: CardTypeRegistry;
  /**
   * 照清单把一个插件装上（跟页面上一样经加载器：按清单起名、挂身份），等它的 `apply` 跑完；返回卸掉它的函数（登记跟着撤掉）。
   * @throws 插件没起来时（清单写错、`apply` 抛错、等不到 `inject` 里的服务），带上诊断
   */
  install(plugin: TestPlugin): Promise<() => Promise<void>>;
}

/** 渲染器登记表、加载器和本机 host 由 {@link createTestChatRenderers} 自己建，不收假的。 */
type ExtraServices = Omit<TestServices, 'chatRenderers' | 'installedPlugins' | 'hosts'>;

/**
 * 在一个独立的根上下文里建一份渲染器登记表，给插件作者测自己的渲染器：装上插件、开渲染范围、看排在哪、
 * 配合 `@openatelier/ui` 的渲染槽画出来。入口还要等别的服务（比如 `open`、`config`）时，经 `services` 给假的。
 */
export function createTestChatRenderers(services: ExtraServices = {}): TestChatRenderers {
  const root = createClientRoot();
  const roster = new PluginRoster();
  const registry = new ChatRendererRegistryService(root, roster);
  // 构造时就登记成 ctx.components、ctx.cardTypes，跟渲染器共用身份表
  const components = new ComponentRegistryService(root, roster);
  const cardTypes = new CardTypeRegistryService(root, roster);
  provideTestServices(root, services);
  const host = createTestLocalHost({ root });
  const plugins = new InstalledPluginsService(root, { roster, app: TEST_APP });
  return {
    registry,
    components,
    cardTypes,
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
