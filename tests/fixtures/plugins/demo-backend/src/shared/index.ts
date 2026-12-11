import { defineRpc, defineService, defineTopic, defineState, z } from '@openatelier/sdk';

const countSchema = z.object({ count: z.number().int().nonnegative() });

/**
 * 两半之间的契约：host 上的一个计数器。服务名带插件 id，只有这个插件能提供；改了入参出参就把 `plugin.json` 的
 * `contract` 加一。
 */
export const counterContract = defineService('alice.demo-backend/counter', {
  version: '1.0',
  methods: {
    increment: defineRpc({
      input: z.object({}),
      output: countSchema,
      risk: 'safe',
      describe: '计数加一，回加完的数',
    }),
  },
  topics: {
    count: defineTopic({
      args: z.object({}),
      snapshot: countSchema,
      event: countSchema,
      sequence: 'host',
      describe: '现在的数：开场是现在的数，之后每加一次推一次',
    }),
  },
});

/**
 * 计数记在状态里（需求 0110）：插件停用再启用、host 重启都还在。导出名固定是 `states`，host 读到它才登记这份状态；
 * 值的规则变了就把 `version` 加一（存下来的版本不一样的当读不懂，从 0 重新数）。
 */
export const countState = defineState({
  name: 'count',
  version: 1,
  schema: z.number().int().nonnegative().default(0),
});

export const states = [countState];
