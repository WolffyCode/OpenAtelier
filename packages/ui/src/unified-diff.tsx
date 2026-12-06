import { memo, type ReactNode } from 'react';
import { joinClassNames } from './controls.tsx';
import { subtleScrollbar } from './scrollbar.ts';
import styles from './unified-diff.module.css';

const ADDED = '+';
const REMOVED = '-';
const FILE_HEADERS = ['+++', '---'];

function lineClassOf(line: string): string | undefined {
  if (FILE_HEADERS.some((header) => line.startsWith(header))) {
    return styles.context;
  }
  if (line.startsWith(ADDED)) {
    return styles.added;
  }
  if (line.startsWith(REMOVED)) {
    return styles.removed;
  }
  return styles.context;
}

/** 数一段统一 diff 里加了几行、删了几行（不算 `+++`、`---` 这两行文件头）。 */
export function countDiffLines(diff: string): { readonly added: number; readonly removed: number } {
  const lines = diff
    .split('\n')
    .filter((line) => !FILE_HEADERS.some((header) => line.startsWith(header)));
  return {
    added: lines.filter((line) => line.startsWith(ADDED)).length,
    removed: lines.filter((line) => line.startsWith(REMOVED)).length,
  };
}

/** 只读的统一 diff：加的行绿、删的行红，其余灰。长了自己滚。 */
export const UnifiedDiff = memo(function UnifiedDiff(props: { readonly diff: string }): ReactNode {
  const lines = props.diff.replace(/\n$/u, '').split('\n');
  return (
    <pre className={joinClassNames(styles.diff, subtleScrollbar)}>
      {lines.map((line, index) => (
        <span key={index} className={lineClassOf(line)}>
          {line}
        </span>
      ))}
    </pre>
  );
});
