import type { ToolDetail } from '@openatelier/sdk';

function prefixed(value: string, sign: string): readonly string[] {
  return value === ''
    ? []
    : value
        .replace(/\n$/u, '')
        .split('\n')
        .map((line) => sign + line);
}

/** 一次改文件的 diff：引擎给了统一 diff 就用它，只给了改前改后就拼一个（删的行、加的行），没有位置。 */
export function diffOfEdit(detail: Extract<ToolDetail, { type: 'edit' }>): string {
  if (detail.unifiedDiff !== undefined) {
    return detail.unifiedDiff;
  }
  const removed = prefixed(detail.oldString ?? '', '-');
  const added = prefixed(detail.newString ?? '', '+');
  return [...removed, ...added].join('\n');
}

/** 写一个文件的 diff：不知道原来有没有，整份都算加的，从第 1 行起。 */
export function diffOfWrite(detail: Extract<ToolDetail, { type: 'write' }>): string {
  const added = prefixed(detail.content ?? '', '+');
  return added.length === 0 ? '' : [`@@ -0,0 +1,${added.length} @@`, ...added].join('\n');
}
