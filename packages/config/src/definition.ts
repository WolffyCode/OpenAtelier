import { isPluginId } from '@openatelier/protocol';
import type { z } from 'zod';

/** 每个配置文件最外层都有的两个键，配置项不能叫这两个名字。 */
export const FILE_KEYS = { schema: '$schema', version: 'version' } as const;

// 分类名就是文件名，别让它跑出配置目录
const CATEGORY_PATTERN = /^[a-z][a-z0-9-]*$/;
const definitions = new WeakSet<object>();

/** 一类配置的声明：分类名（核心短名或插件 id，路径由 configPaths 决定）、文件结构的版本、每一项的规则和默认值。 */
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
  assertConfigCategory(category);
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
  definitions.add(config);
  return config;
}

/** 判断是否是 defineConfig 校验过的声明；加载插件 shared 时不接受伪造的同形对象。 */
export function isConfigDefinition(value: unknown): value is ConfigDefinition {
  return typeof value === 'object' && value !== null && definitions.has(value);
}

/** 分类参与文件路径，所有使用路径的入口都必须校验。 */
export function assertConfigCategory(category: string): void {
  if (!CATEGORY_PATTERN.test(category) && !isPluginId(category)) {
    throw new Error(
      `配置分类 ${category} 要写成核心短名（小写字母开头，字母、数字和短横线）或插件 id`,
    );
  }
}
