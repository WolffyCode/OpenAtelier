// 甲的保险箱服务契约（需求 0248）：只许声明。K7 的〔服务〕验收经门面调它
import { defineRpc, defineService, secretRefSchema, z } from '@openatelier/sdk';

/** 保险箱 1.0：`store` 存一个密钥回引用，`reveal` 用引用换回明文，`names` 列出存过的名字。 */
export const vaultContract = defineService('tester.secret-keeper/vault', {
  version: '1.0',
  allow: ['system', 'official', 'personal'],
  methods: {
    store: defineRpc({
      input: z.object({ name: z.string(), value: z.string() }),
      output: z.object({ ref: secretRefSchema }),
      risk: 'safe',
      describe: '存一个密钥，回它的引用',
    }),
    reveal: defineRpc({
      input: z.object({ ref: secretRefSchema }),
      output: z.object({ value: z.string() }),
      risk: 'read',
      describe: '用引用换回明文',
    }),
    names: defineRpc({
      input: z.object({}),
      output: z.object({ names: z.array(z.string()) }),
      risk: 'read',
      describe: '列出存过的密钥名字（不带明文）',
    }),
  },
  topics: {},
});

/** 保险箱的契约类型。 */
export type VaultContract = typeof vaultContract;
