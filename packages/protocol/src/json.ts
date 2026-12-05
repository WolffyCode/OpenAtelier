import { z } from 'zod';

/** 能原样存成 JSON 的值：模型的参数、要持久化的状态、协议里不解释的数据都必须是它。 */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** {@link JsonValue} 的 schema：协议里原样转交、不解释结构的值用它校验。 */
export const jsonValueSchema: z.ZodType<JsonValue> = z.json();
