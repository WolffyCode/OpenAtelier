// 判断两个页签、或者页签和打开请求是不是同一个东西：都按接收组件的 params schema 规范化之后，
// 做跟键的顺序无关的深比较（需求 0003）

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 两个 JSON 值是不是一样：数组按顺序比，对象不管键的顺序。 */
export function isSameJson(first: unknown, second: unknown): boolean {
  if (Array.isArray(first) || Array.isArray(second)) {
    const isSameLength =
      Array.isArray(first) && Array.isArray(second) && first.length === second.length;
    return isSameLength && first.every((item, index) => isSameJson(item, second[index]));
  }
  if (!isPlainObject(first) || !isPlainObject(second)) {
    return Object.is(first, second);
  }
  const keys = Object.keys(first);
  const hasSameKeys =
    keys.length === Object.keys(second).length && keys.every((key) => Object.hasOwn(second, key));
  return hasSameKeys && keys.every((key) => isSameJson(first[key], second[key]));
}
