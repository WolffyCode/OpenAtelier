/**
 * 发版脚本写出的 JSON 文件统一的样子（需求 0184）：两格缩进、末尾换行。总清单的签名签的就是这些字节。读附件里的 JSON
 * 也在这里。
 */
const JSON_INDENT = 2;

export function jsonFileBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, JSON_INDENT)}\n`);
}

/** 按 UTF-8 读一段 JSON；不是 JSON 是 undefined，交给调用方的 schema 当「格式不对」报。 */
export function parseJsonOrUndefined(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    // 不是 JSON：当格式不对，交给 schema 报
    return undefined;
  }
}
