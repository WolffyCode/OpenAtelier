import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { codeToolbarLabels, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Render saved detail text with Harness's shared, compact Markdown component. */
export function Markdown({ text, t }: { text: string } & PropsLocale<'timeline'>): ReactNode {
  const labels = useMemo(
    () => ({
      code: {
        copyLabel: t('markdownCopy'),
        copiedLabel: t('markdownCopied'),
        toolbarLabels: codeToolbarLabels(t),
      },
      footnotes: t('markdownFootnotes'),
    }),
    [t],
  )
  return (
    <div className="timeline-markdown">
      <MarkdownText text={text} labels={labels} variant="compact" />
    </div>
  )
}
