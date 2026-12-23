/** A quoted piece of code in the colors its file has in the preview. */
import type { ReactNode } from 'react'
import { CodeLines, languageForPath } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DocumentFragmentProps } from '../document/contract.ts'

/**
 * Draw the asked lines of a fragment.
 * @param props - the text, the lines and the file name.
 * @returns the lines.
 */
export function CodeFragment({ name, text, streaming, start, end, numbers }: DocumentFragmentProps): ReactNode {
  return <CodeLines text={text} lang={languageForPath(name)} streaming={streaming} start={start} end={end} numbers={numbers} />
}
