import { element } from '../../elements.ts'
import { copyText } from './copy.ts'
import { fold, setText } from './fold.ts'
import type { RowView } from './types.ts'
import type { ChatRow } from '../rows.ts'

export function reasoning(row: ChatRow): RowView {
  let text = ''
  let content: Text | undefined
  const disclosure = fold('lightbulb', (body) => {
    if (!content) {
      content = document.createTextNode('')
      body.append(element('div', 'detail-thought', content), copyText(() => text))
    }
    setText(content, text)
  })
  function update({ item }: ChatRow) {
    if (item.type !== 'reasoning') return
    text = item.text
    disclosure.update('思考', text, !text)
  }
  update(row)
  return { node: disclosure.node, update }
}
