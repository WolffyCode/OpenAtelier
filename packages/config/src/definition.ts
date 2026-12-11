import { isPluginId } from '@openatelier/protocol';
import type { z } from 'zod';

/** 每个配置文件最外层都有的两个键，配置项不能叫这两个名字。 */
export const FILE_KEYS = { schema: '$schema', version: 'version' } as const;

// 分类名就是文件名，别让它跑出配置目录
const CATEGORY_PATTERN = /^[a-z][a-z0-9-]*$/;
const definitions = new WeakSet<object>();

/**
 * 一类配置归谁（需求 0245）：`device` 是这个客户端的（语言、外观、快捷键），存在提供页面的那台主机上；`host` 是那台主机
 * 的（模型提供方、插件的启用），读写时写明哪台。同一类只有一种范围。
 */
export const CONFIG_SCOPES = ['device', 'host'] as const;

/** 一类配置归谁，见 {@link CONFIG_SCOPES}。 */
export type ConfigScope = (typeof CONFIG_SCOPES)[number];

/** 一类配置的声明：分类名（核心短名或插件 id，路径由 configPaths 决定）、范围、文件结构的版本、每一项的规则和默认值。 */
export interface ConfigDefinition<
  Schema extends z.ZodObject = z.ZodObject,
  Scope extends ConfigScope = ConfigScope,
> {
  readonly category: string;
  readonly scope: Scope;
  readonly version: number;
  readonly schema: Schema;
}

/**
 * 声明一类配置（需求 0050、0245）。每一项都要能不写：写 `.default(…)` 或 `.optional()`。
 * @throws 分类名不合规矩、范围不是 device 或 host、有必填的项、占用了每个文件都有的 `$schema` 或 `version` 时
 */
export function defineConfig<Schema extends z.ZodObject, Scope extends ConfigScope>(
  config: ConfigDefinition<Schema, Scope>,
): ConfigDefinition<Schema, Scope> {
  const { category, schema } = config;
  assertConfigCategory(category);
  // 插件的 shared.js 不经类型检查，没写、写错范围都在这里挡
  if (!CONFIG_SCOPES.includes(config.scope)) {
    throw new Error(`配置分类 ${category} 要写 scope：${CONFIG_SCOPES.join(' 或 ')}`);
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
  definitions.add(config);
  return config;
}

/** 判断是否是 defineConfig 校验过的声明；加载插件 shared 时不接受伪造的同形对象。 */
export function isConfigDefinition(value: unknown): value is ConfigDefinition {
  return typeof value === 'object' && value !== null && definitions.has(value);
}

/**
 * 读写一类配置前核它的范围：类型上已经分开，这里挡不经类型检查的调用（插件的 js）。
 * @throws 这类配置不是 `scope` 范围的时候
 */
export function assertConfigScope(config: ConfigDefinition, scope: ConfigScope): void {
  if (config.scope !== scope) {
    throw new Error(
      `配置分类 ${config.category} 是 ${config.scope} 范围的，不能当 ${scope} 范围的读写`,
    );
  }
}

/** 分类参与文件路径，所有使用路径的入口都必须校验。 */
export function assertConfigCategory(category: string): void {
  if (!CATEGORY_PATTERN.test(category) && !isPluginId(category)) {
    throw new Error(
      `配置分类 ${category} 要写成核心短名（小写字母开头，字母、数字和短横线）或插件 id`,
    );
  }
}
