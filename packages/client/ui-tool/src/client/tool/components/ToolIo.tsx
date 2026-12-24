/** What a call was given and what it returned, one framed block under the other. */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { CodeBlock, codeToolbarLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ToolIo.module.css'

/** Whether a text is a JSON object or list; a bare number or word reads the same without colors. */
function isJson(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null
  } catch (_error) {
    // Most tools return plain text, which JSON.parse rejects.
    return false
  }
}

function IoBlock({ name, text, isError, t }: {
  name: string
  text: string
  isError: boolean
  t: TranslateNS<'conversation'>
}): ReactNode {
  return (
    <CodeBlock
      title={<span className={css.name}>{name}</span>} code={text} lang={isJson(text) ? 'json' : undefined} lineNumbers={false}
      className={clsx(css.block, isError && css.error)}
      copyLabel={t('copy')} copiedLabel={t('copied')} toolbarLabels={codeToolbarLabels(t)}
    />
  )
}

/**
 * Render a call's input and output; JSON has its colors, anything else is plain text.
 * @param props.input - what the call was given; null leaves it out.
 * @param props.output - what it returned; null while it runs.
 * @param props.isError - whether the call failed, so the output says why.
 * @param props.t - the conversation's words.
 * @returns the blocks in one card.
 */
export function ToolIo({ input, output, isError, t }: {
  input: string | null
  output: string | null
  isError: boolean
  t: TranslateNS<'conversation'>
}): ReactNode {
  return (
    <div className={css.card} data-tool-io="">
      {input !== null && <IoBlock name={t('row.input')} text={input} isError={false} t={t} />}
      {output !== null && <IoBlock name={t('row.output')} text={output} isError={isError} t={t} />}
    </div>
  )
}
