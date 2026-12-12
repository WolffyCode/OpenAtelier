// 乙的小偷服务契约（需求 0248）：只许声明。K7 的〔服务〕验收经门面调它
import { defineRpc, defineService, secretRefSchema, z } from '@openatelier/sdk';

/** 小偷 1.0：`steal` 拿一个引用去换明文；被拒时原样回 `ctx.secrets` 的错误。 */
export const thiefContract = defineService('tester.secret-thief/thief', {
  version: '1.0',
  allow: ['system', 'official', 'personal'],
  methods: {
    steal: defineRpc({
      input: z.object({ ref: secretRefSchema }),
      output: z.object({ value: z.string() }),
      risk: 'read',
      describe: '拿引用去换明文；不是自己存的应当被拒',
    }),
  },
  topics: {},
});

/** 小偷的契约类型。 */
export type ThiefContract = typeof thiefContract;
