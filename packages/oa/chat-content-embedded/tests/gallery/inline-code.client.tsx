/** One reply in a column of a chosen width, drawn by the shipped Markdown view. */
import { createRoot } from 'react-dom/client'
import '../../../../client/ui-theme/src/styles/base.css'
import {
  codeToolbarLabels, MarkdownDelegateProvider, MarkdownText, markdownTableLabels, type MarkdownLabels,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from './inline-code-window.d.ts'

const spelled = (key: string): string => key
const labels: MarkdownLabels = {
  code: { copyLabel: 'copy', copiedLabel: 'copied', toolbarLabels: codeToolbarLabels(spelled) },
  footnotes: 'footnotes',
  table: markdownTableLabels(spelled),
}
const openNothing = (): void => {}

const place = document.getElementById('root')
if (place === null) throw new Error('no place to draw in')
const root = createRoot(place)
window.oaShowReply = (text, width, variant) => {
  place.style.width = `${width}px`
  root.render(
    <MarkdownDelegateProvider openFile={openNothing}>
      <MarkdownText key={`${width}-${variant}-${text}`} text={text} labels={labels} variant={variant} />
    </MarkdownDelegateProvider>,
  )
}
