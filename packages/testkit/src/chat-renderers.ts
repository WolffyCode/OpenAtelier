import { ChatRendererRegistryService, createClientRoot } from '@openatelier/client-core';
import type { ChatRendererRegistry, Context } from '@openatelier/sdk';

/** 一个插件模块：插件 id、要等的服务、入口。插件包的入口文件导出的就是这三样。 */
export interface TestPlugin {
  readonly name: string;
  readonly inject?: readonly string[];
  apply(ctx: Context): void;
}

/** {@link createTestChatRenderers} 建出来的东西。 */
export interface TestChatRenderers {
  /** 真实的渲染器登记表：跟页面上用的是同一份实现。 */
  readonly registry: ChatRendererRegistry;
  /** 把一个插件装上，等它的 `apply` 跑完；返回卸掉它的函数（登记跟着撤掉）。 */
  install(plugin: TestPlugin): Promise<() => Promise<void>>;
}

/**
 * 在一个独立的根上下文里建一份渲染器登记表，给插件作者测自己的渲染器：装上插件、开渲染范围、看排在哪、
 * 配合 `@openatelier/ui` 的渲染槽画出来。
 */
export function createTestChatRenderers(): TestChatRenderers {
  const root = createClientRoot();
  const registry = new ChatRendererRegistryService(root);
  return {
    registry,
    install(plugin) {
      return new Promise((resolve) => {
        const fiber = root.plugin({
          name: plugin.name,
          inject: [...(plugin.inject ?? [])],
          apply(ctx: Context) {
            plugin.apply(ctx);
            resolve(() => fiber.dispose());
          },
        });
      });
    },
  };
}
