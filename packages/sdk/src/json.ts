/** 能原样存成 JSON 的值：模型的参数、要持久化的状态都必须是它。 */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
