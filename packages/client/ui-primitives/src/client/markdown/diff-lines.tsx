/** The one look of a diff's lines: the row's own fill and marker, and the code in the colors it has elsewhere. */
import { Fragment, type CSSProperties, type ReactNode } from 'react'
import clsx from 'clsx'
import { isDiffContent, type DiffRow } from './diff-fence.ts'
import type { HighlightSpan } from './highlight.ts'
import css from './diff-lines.module.css'

/** Line class per row kind. */
const ROW_CLASS: Record<DiffRow['kind'], string | undefined> = {
  add: css.add,
  del: css.del,
  hunk: css.hunk,
  meta: css.meta,
  path: css.path,
  context: undefined,
}

/**
 * How wide the numbers of a diff are, the same for every part of it.
 * @param rows - all of its rows.
 * @returns the digits of the longest number; undefined when no row has one.
 */
export function diffNumberWidth(rows: readonly DiffRow[]): number | undefined {
  const last = rows.reduce((highest, { line = 0 }) => Math.max(highest, line), 0)
  return last === 0 ? undefined : Math.max(2, String(last).length)
}

/**
 * Render consecutive rows of a diff as one `pre`; its text is the source's.
 * @param props.rows - the rows to show.
 * @param props.first - the first row's index in the whole diff.
 * @param props.tokens - colored runs by row index; rows without them are plain.
 * @param props.numberWidth - digits the line numbers take; undefined shows none.
 * @returns the lines.
 */
export function DiffLines({ rows, first, tokens, numberWidth }: {
  rows: readonly DiffRow[]
  first: number
  tokens: ReadonlyMap<number, readonly HighlightSpan[]> | undefined
  numberWidth?: number | undefined
}): ReactNode {
  const style = numberWidth === undefined ? undefined : { '--diff-number-width': `${numberWidth}ch` } as CSSProperties
  return (
    <pre className={clsx(css.lines, numberWidth !== undefined && css.numbered)} style={style}><code>{rows.map((row, index) => (
      <Fragment key={first + index}>
        {index > 0 && '\n'}
        <span className={clsx('line', css.line, ROW_CLASS[row.kind])} data-number={numberWidth === undefined ? undefined : row.line}>
          <DiffRowText row={row} spans={tokens?.get(first + index)} />
        </span>
      </Fragment>
    ))}</code></pre>
  )
}

function DiffRowText({ row, spans }: { row: DiffRow; spans: readonly HighlightSpan[] | undefined }): ReactNode {
  if (!isDiffContent(row)) return row.raw
  return (
    <>
      <span className={css.marker}>{row.marker}</span>
      {spans === undefined ? row.body : spans.map((span, index) => <span key={index} style={span.style}>{span.text}</span>)}
    </>
  )
}
