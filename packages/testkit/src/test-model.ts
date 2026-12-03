import {
  createClientRoot,
  createModelInstance,
  type ModelInstance,
} from '@openatelier/client-core';
import type { CommandSpecs, ModelDefinition } from '@openatelier/sdk';

/**
 * 在一个独立的根上下文里建一个模型实例，给插件作者测自己的模型用：调命令、读状态、暂停和恢复。
 * @throws（Promise 失败）参数不合 schema，或者模型的 `create` 抛错时
 */
export function createTestModel<State, Specs extends CommandSpecs>(
  definition: ModelDefinition<State, Specs>,
  params: unknown = {},
): Promise<ModelInstance<State, Specs>> {
  return createModelInstance({ parent: createClientRoot(), id: 'tab_test', definition, params });
}
