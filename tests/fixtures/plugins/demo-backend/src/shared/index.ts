import { defineRpc, defineService, defineTopic, z } from '@openatelier/sdk';

const countSchema = z.object({ count: z.number().int().nonnegative() });

/**
 * 两半之间的契约：host 上的一个计数器。服务名带插件 id，只有这个插件能提供；改了入参出参就把 `plugin.json` 的
 * `contract` 加一。
 */
export const counterContract = defineService('alice.demo-backend/counter', {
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
