import {
  createClientRoot,
  createModelInstance,
  type ModelInstance,
} from '@openatelier/client-core';
import type { CommandSpecs, ModelDefinition, OpenService } from '@openatelier/sdk';

/** 测模型时替它提供的服务：模型在 `create` 里拿到的 `ctx` 上就有它们。 */
export interface TestServices {
  /** 假的打开服务：测「点了会打开什么」时用它记下请求、交回想要的结果。 */
  readonly open?: OpenService;
}

/**
 * 在一个独立的根上下文里建一个模型实例，给插件作者测自己的模型用：调命令、读状态、暂停和恢复。
 * @throws（Promise 失败）参数不合 schema，或者模型的 `create` 抛错时
 */
export function createTestModel<State, Specs extends CommandSpecs>(
  definition: ModelDefinition<State, Specs>,
  params: unknown = {},
  services: TestServices = {},
): Promise<ModelInstance<State, Specs>> {
  const root = createClientRoot();
  if (services.open !== undefined) {
    root.provide('open', services.open);
  }
  return createModelInstance({ parent: root, id: 'tab_test', definition, params });
}
