/** 这个错误是不是「没有这个文件、目录」（`ENOENT`）。读文件时没有就当空的那几处共用。 */
export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
