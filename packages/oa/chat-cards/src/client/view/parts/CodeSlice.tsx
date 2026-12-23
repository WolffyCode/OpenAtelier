/** A few lines of a file with their numbers, the one that matters marked. */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { CodeLines, languageForPath } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './parts.module.css'

/** @see CodeSlice */
export interface CodeSliceProps {
  readonly text: string
  /** The file, which tells the language; without it the lines have no colors. */
  readonly path?: string | undefined
  /** Number of the first line; without it the lines have none. */
  readonly firstLine?: number | undefined
  /** Number of the marked line. */
  readonly markedLine?: number | undefined
}

/**
 * Draw the lines, long ones wrapped.
 * @param props - the lines and what is known of them.
 * @returns the lines in a box.
 */
export function CodeSlice({ text, path, firstLine, markedLine }: CodeSliceProps): ReactNode {
  const lang = path === undefined ? undefined : languageForPath(path)
  return (
    <div className={css.code} data-code-wrap="true">
      {text.split('\n').map((_, index) => {
        const number = firstLine === undefined ? undefined : firstLine + index
        return (
          <div key={index} className={clsx(number !== undefined && number === markedLine && css.marked)}>
            {number !== undefined && <i>{number}</i>}
            <CodeLines text={text} lang={lang} start={index} end={index + 1} />
          </div>
        )
      })}
    </div>
  )
}
