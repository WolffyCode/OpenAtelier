/**
 * 发版脚本写出的 JSON 文件统一的样子（需求 0184）：两格缩进、末尾换行。总清单的签名签的就是这些字节。
 */
const JSON_INDENT = 2;

export function jsonFileBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, JSON_INDENT)}\n`);
}
