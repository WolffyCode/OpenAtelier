import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { jsonValueSchema } from './json.ts';

/**
 * 配置文件的一处问题是哪一类：`syntax` 整个解析不了；`invalid` 某一项不合规则，当没写；`newer-version` 文件来自更新的
 * 版本，认得的照用、不许写；`unreadable` 文件读不了（没权限）。
 */
export const CONFIG_PROBLEM_KINDS = ['syntax', 'invalid', 'newer-version', 'unreadable'] as const;

/** 配置文件里的一处问题：哪个文件、哪一项、第几行第几列（从 1 数；说不出在哪时是 `null`）。 */
export const configProblemSchema = z.object({
  kind: z.enum(CONFIG_PROBLEM_KINDS),
  /** 文件在 host 上的绝对路径。 */
  file: z.string(),
  /** 是哪一项；不是某一项的问题时是空的。 */
  path: z.array(z.string()).readonly(),
  position: z.object({ line: z.int().min(1), column: z.int().min(1) }).nullable(),
});

/** 配置文件里的一处问题，见 {@link configProblemSchema}。 */
export type ConfigProblem = z.output<typeof configProblemSchema>;

const configPathSchema = z.array(z.string()).min(1).readonly();

/**
 * 密钥文件都放在 host 数据目录（`$OPENATELIER_HOME`）下的这个子目录里（比如模型提供方的密钥）。不放在 `config/` 下：
 * 用户可能把配置目录放进自己的仓库同步。host 上的插件经 `ctx.app.paths.secrets` 拿到它的位置。
 */
export const SECRETS_DIRECTORY = 'secrets';

/** 改一项：`set` 写成这个值，`remove` 从文件里删掉、退回默认值。`path` 是从最外层往里的键。 */
export const configChangeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set'), path: configPathSchema, value: jsonValueSchema }),
  z.object({ op: z.literal('remove'), path: configPathSchema }),
]);

/** 改配置里的一项，见 {@link configChangeSchema}。 */
export type ConfigChange = z.output<typeof configChangeSchema>;

/** 一类配置现在的样子：文件里写了的、合规则的那些项（不补默认值），和文件里的问题。 */
export const configStateSchema = z.object({
  values: z.record(z.string(), jsonValueSchema),
  problems: z.array(configProblemSchema),
});

/** 一类配置现在的样子，见 {@link configStateSchema}。 */
export type ConfigState = z.output<typeof configStateSchema>;

/**
 * 配置的存取（需求 0050）：每类一个文件，在 host 的数据目录里。默认值不经协议，各端按自己的声明补。
 * 没有这一类时方法和话题都回 `NOT_FOUND`。
 */
export const configContract = defineService('openatelier.shell/config', {
  version: '1.0',
  // 写核心分类只给系统插件，由 host 按分类核（需求 0050 的分类权限）
  allow: ['system', 'official', 'personal'],
  methods: {
    update: defineRpc({
      input: z.object({ category: z.string(), changes: z.array(configChangeSchema).min(1) }),
      output: z.object({}),
      risk: 'privileged',
      describe:
        '改一类配置里的几项，要么都写进文件，要么都不写。值不合规则回 INVALID_INPUT；文件解析不了、来自更新的版本、一直在被别人改时回 CONFLICT',
    }),
  },
  topics: {
    values: defineTopic({
      args: z.object({ category: z.string() }),
      snapshot: configStateSchema,
      event: configStateSchema,
      sequence: 'host',
      describe: '一类配置现在的样子；文件变了（手改、别的客户端改）就推一份新的整份',
    }),
  },
});
