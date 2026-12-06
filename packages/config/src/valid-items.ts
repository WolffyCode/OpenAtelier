import type { JsonValue } from '@openatelier/protocol';
import type { z } from 'zod';
import type { ConfigDefinition } from './definition.ts';

/** 一类配置里写了的那些项，没补默认值。 */
export type ConfigItems = Readonly<Record<string, JsonValue>>;

/** 不合规则的一项：从最外层往里的键，和校验库说的原因（英文，只给日志用）。 */
export interface InvalidItem {
  readonly path: readonly string[];
  readonly reason: string;
}

/** 这个 JSON 值是不是对象（不是数组、不是 `null`）。 */
function isJsonObject(value: JsonValue | undefined): value is ConfigItems {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 出问题的地方属于哪一项：顺着键往里走，走到写了的、最里面的一项为止。数组是一整项，不单独去掉其中一个；
 * 少写了必填的键时，那一组整个算一项。
 */
function itemPathOf(issuePath: readonly PropertyKey[], items: ConfigItems): readonly string[] {
  const itemPath: string[] = [];
  let current: JsonValue | undefined = items;
  for (const segment of issuePath) {
    const key = String(segment);
    if (!isJsonObject(current) || !Object.hasOwn(current, key)) {
      break;
    }
    itemPath.push(key);
    current = current[key];
  }
  return itemPath;
}

function withoutItem(items: ConfigItems, path: readonly string[]): ConfigItems {
  const [key, ...rest] = path;
  // 说不出是哪一项（规则写在整份上）：整份都当没写，空的一定合规则
  if (key === undefined) {
    return {};
  }
  if (rest.length === 0) {
    return Object.fromEntries(Object.entries(items).filter(([each]) => each !== key));
  }
  const group = items[key];
  return isJsonObject(group) ? { ...items, [key]: withoutItem(group, rest) } : items;
}

/**
 * 从一份写出来的配置里留下认得的、合规则的项；不合规则的一项项去掉，并说出是哪些。
 * 不认识的键（含 `$schema`、`version`）不在结果里，也不算错。
 */
export function keepValidItems(
  config: ConfigDefinition,
  written: ConfigItems,
): { readonly values: ConfigItems; readonly invalid: readonly InvalidItem[] } {
  let values: ConfigItems = Object.fromEntries(
    Object.entries(written).filter(([key]) => Object.hasOwn(config.schema.shape, key)),
  );
  const invalid: InvalidItem[] = [];
  for (;;) {
    const issue = config.schema.safeParse(values).error?.issues[0];
    if (issue === undefined) {
      return { values, invalid };
    }
    const path = itemPathOf(issue.path, values);
    invalid.push({ path, reason: issue.message });
    values = withoutItem(values, path);
  }
}

/** 补上默认值，得出一份完整的配置；不合规则的项当没写。 */
export function resolveConfig<Schema extends z.ZodObject>(
  config: ConfigDefinition<Schema>,
  written: ConfigItems,
): z.output<Schema> {
  return config.schema.parse(keepValidItems(config, written).values);
}
