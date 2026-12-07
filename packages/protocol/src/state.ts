import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { jsonValueSchema } from './json.ts';
import { pluginIdSchema } from './plugins.ts';

// 状态名就是 host 上的文件名：别让它跑出插件自己的目录
const STATE_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/** 是不是状态名的写法：插件里唯一的短横线名字，小写字母开头，比如 `recent-folders`。 */
export function isStateName(name: string): boolean {
  return STATE_NAME_PATTERN.test(name);
}

/** 状态名的 schema，见 {@link isStateName}。 */
export const stateNameSchema = z
  .string()
  .refine(isStateName, '要写成小写字母、数字和短横线，字母开头');

/** 一份状态现在的样子：值和它的 revision（每成功写一次加一）。没存过时值是默认值、revision 是 0。 */
export const stateSnapshotSchema = z.object({
  value: jsonValueSchema,
  revision: z.number().int().nonnegative(),
});

/** 一份状态现在的样子，见 {@link stateSnapshotSchema}。 */
export type StateSnapshot = z.output<typeof stateSnapshotSchema>;

const revisionSchema = z.number().int().nonnegative();
const stateRefSchema = z.object({ plugin: pluginIdSchema, name: stateNameSchema });

/**
 * 插件状态 `ctx.state` 在协议上的样子（需求 0110）。核心服务，只有 host 自己能提供。`plugin` 由客户端的框架按调用方
 * 认出来填上，host 查这个插件装着、该跑、声明过这个名字，查不到回 `NOT_FOUND`；默认值不经协议，各端按自己的声明补。
 */
export const stateContract = defineService('state', {
  methods: {
    get: defineRpc({
      input: stateRefSchema,
      output: stateSnapshotSchema,
      risk: 'read',
      describe:
        '读插件的一份状态：值和它的 revision。没存过时值是默认值、revision 是 0；这个插件没装、不该跑或者没声明这个名字回 NOT_FOUND',
    }),
    update: defineRpc({
      input: stateRefSchema.extend({
        value: jsonValueSchema,
        expectedRevision: revisionSchema,
      }),
      output: z.object({ revision: revisionSchema }),
      risk: 'safe',
      describe:
        '整份换掉插件的一份状态，回新的 revision。expectedRevision 跟现在的不一样回 CONFLICT（别的窗口刚改过），值不合这个插件的声明回 INVALID_INPUT；没声明的名字回 NOT_FOUND',
    }),
  },
  topics: {
    changes: defineTopic({
      args: stateRefSchema,
      snapshot: stateSnapshotSchema,
      event: stateSnapshotSchema,
      sequence: 'host',
      describe: '一份状态现在的样子：开场是整份，之后每次被改了（别的窗口、后台半）推一份新的整份',
    }),
  },
});
