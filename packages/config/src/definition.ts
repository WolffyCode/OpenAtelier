import type { z } from 'zod';

/** 每个配置文件最外层都有的两个键，配置项不能叫这两个名字。 */
export const FILE_KEYS = { schema: '$schema', version: 'version' } as const;

// 分类名就是文件名，别让它跑出配置目录
const CATEGORY_PATTERN = /^[a-z][a-z0-9-]*$/;

/** 一类配置的声明：分类名（文件是 `config/<分类>.json`）、文件结构的版本、每一项的规则和默认值。 */
export interface ConfigDefinition<Schema extends z.ZodObject = z.ZodObject> {
  readonly category: string;
  readonly version: number;
  readonly schema: Schema;
}

/**
 * 声明一类配置（需求 0050）。每一项都要能不写：写 `.default(…)` 或 `.optional()`。
 * @throws 分类名不合规矩、有必填的项、占用了每个文件都有的 `$schema` 或 `version` 时
 */
export function defineConfig<Schema extends z.ZodObject>(
  config: ConfigDefinition<Schema>,
): ConfigDefinition<Schema> {
  const { category, schema } = config;
  if (!CATEGORY_PATTERN.test(category)) {
    throw new Error(`配置分类 ${category} 要写成小写字母、数字和短横线，字母开头`);
  }
  const reservedKey = Object.values(FILE_KEYS).find((key) => Object.hasOwn(schema.shape, key));
  if (reservedKey !== undefined) {
    throw new Error(`配置分类 ${category} 的 ${reservedKey} 是每个文件都有的，换个名字`);
  }
  const defaults = schema.safeParse({});
  if (!defaults.success) {
    throw new Error(`配置分类 ${category} 有必填的项，每一项都要有默认值或者可以不写`, {
      cause: defaults.error,
    });
  }
  return config;
}
