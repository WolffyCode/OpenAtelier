import type { JsonValue } from '@openatelier/sdk';

const MCP_NAME = /^mcp__(?<server>.+?)__(?<tool>.+)$/u;
const SEPARATOR = ' · ';

/** 工具给人看的名字：MCP 的写成「服务 · 工具」，别的照原样。 */
export function toolTitleOf(name: string): string {
  const groups = MCP_NAME.exec(name)?.groups;
  return groups === undefined ? name : [groups['server'], groups['tool']].join(SEPARATOR);
}

function parsedOr(text: string): JsonValue {
  const isJsonLike = /^\s*[[{]/u.test(text);
  if (!isJsonLike) {
    return text;
  }
  try {
    const parsed: JsonValue = JSON.parse(text);
    return parsed;
  } catch {
    // 只是开头像 JSON 的普通文字：照原样显示
    return text;
  }
}

/** 是不是普通对象（不是数组、不是 `null`）。 */
export function isPlainObject(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textPartOf(value: JsonValue): string | null {
  const text = isPlainObject(value) && value['type'] === 'text' ? value['text'] : null;
  return typeof text === 'string' ? text : null;
}

/**
 * 工具返回的东西剥到能看的那一层：MCP 把结果包成 `{ content: [{ type: 'text', text }] }`，文字里常常又是一份 JSON。
 * 认不出的包装原样返回。
 */
export function unwrapToolValue(value: JsonValue): JsonValue {
  if (typeof value === 'string') {
    return parsedOr(value);
  }
  const parts = isPlainObject(value) ? value['content'] : value;
  if (!Array.isArray(parts) || parts.length === 0) {
    return value;
  }
  const texts = parts.map((part: JsonValue) => textPartOf(part));
  if (texts.includes(null)) {
    return value;
  }
  const values = texts.map((text) => parsedOr(text ?? ''));
  return values.length === 1 ? (values[0] ?? null) : values;
}
