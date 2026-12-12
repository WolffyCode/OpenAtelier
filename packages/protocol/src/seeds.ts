import { z } from 'zod';
import { pluginIdSchema } from './ids.ts';
import { pluginEntryFileSchema } from './plugin-entry.ts';

/**
 * 安装包带的插件包（需求 0268）：`Contents/Resources/app/plugins/` 下的 `seeds.json`、`seeds.sig` 和各插件包。流水线的
 * `seeds` 作业写、签，host 启动时核了签名再装。签名跟总清单同一把清单钥匙、同一种签名文件，签的是 `seeds.json` 的原始字节。
 */
export const SEEDS_FORMAT = 1;

/** 种子清单的文件名。 */
export const SEEDS_FILE = 'seeds.json';

/** 种子清单的签名文件名。 */
export const SEEDS_SIGNATURE_FILE = 'seeds.sig';

/** 安装包带的一个系统插件：哪一版、包文件（名字就是总清单附件的名字，跟 `seeds.json` 放在同一个目录）。 */
export const seedPluginSchema = z.object({
  id: pluginIdSchema,
  version: z.string(),
  kind: z.literal('system'),
  file: pluginEntryFileSchema,
});

/** 安装包带的一个系统插件，见 {@link seedPluginSchema}。 */
export type SeedPlugin = z.output<typeof seedPluginSchema>;

/** `seeds.json` 整份：哪一版软件带的，带了哪些插件（一个插件只有一条）。 */
export const seedsSchema = z.object({
  format: z.literal(SEEDS_FORMAT),
  app: z.string(),
  plugins: z
    .array(seedPluginSchema)
    .refine(
      (plugins) => new Set(plugins.map(({ id }) => id)).size === plugins.length,
      '同一个插件只能带一份',
    ),
});

/** `seeds.json` 整份，见 {@link seedsSchema}。 */
export type Seeds = z.output<typeof seedsSchema>;
