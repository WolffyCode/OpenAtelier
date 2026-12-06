import { memo, useMemo, type ReactNode } from 'react';
import { CodeLineText } from './code-lines.tsx';
import styles from './code.module.css';
import { joinClassNames } from './controls.tsx';
import { diffRowsOf, type DiffRow } from './diff-rows.ts';
import {
  codeLinesOf,
  languageOfPath,
  useParser,
  type CodeLine,
  type CodeParser,
} from './highlight.ts';
import { subtleScrollbar } from './scrollbar.ts';

const SIGNS = { added: '+', removed: '−', context: '', gap: '' } as const;
const GAP_MARK = '⋯ ';

// 一段改动的新旧两边各自拼成连着的代码再上色：一行一行单独解析，跨行的注释、字符串颜色会错
function coloredLines(
  rows: readonly DiffRow[],
  parser: CodeParser | null,
): ReadonlyMap<DiffRow, CodeLine> {
  const lines = new Map<DiffRow, CodeLine>();
  for (const hidden of ['added', 'removed'] as const) {
    const side = rows.filter((row) => row.kind !== hidden);
    const colored = codeLinesOf(side.map((row) => row.text).join('\n'), parser);
    for (const [index, row] of side.entries()) {
      lines.set(row, colored[index] ?? []);
    }
  }
  return lines;
}

/**
 * 只读的统一 diff：左边行号（删的写旧文件的，别的写新文件的），加的绿、删的红，代码按 `filePath` 的语言上色，
 * 长了自己滚。diff 没带位置时不写行号。
 */
export const UnifiedDiff = memo(function UnifiedDiff(props: {
  readonly diff: string;
  readonly filePath?: string;
}): ReactNode {
  const { diff, filePath } = props;
  const parser = useParser(filePath === undefined ? null : languageOfPath(filePath));
  const rows = useMemo(() => diffRowsOf(diff), [diff]);
  const lines = useMemo(() => coloredLines(rows, parser), [rows, parser]);
  const hasNumbers = rows.some((row) => row.lineNumber !== null);
  return (
    <pre
      className={joinClassNames(
        styles.lines,
        styles.diff,
        subtleScrollbar,
        !hasNumbers && styles.unnumbered,
      )}
    >
      <div className={styles.inner}>
        {rows.map((row, index) =>
          row.kind === 'gap' ? (
            <div key={index} className={styles.gap}>
              {GAP_MARK + row.text}
            </div>
          ) : (
            <div
              key={index}
              className={joinClassNames(
                styles.line,
                row.kind === 'added' && styles.added,
                row.kind === 'removed' && styles.removed,
              )}
            >
              {hasNumbers ? <span className={styles.lineNumber}>{row.lineNumber}</span> : null}
              <span className={styles.sign}>{SIGNS[row.kind]}</span>
              <CodeLineText line={lines.get(row) ?? []} />
            </div>
          ),
        )}
      </div>
    </pre>
  );
});
