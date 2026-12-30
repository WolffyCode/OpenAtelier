import type { ChatRow } from '../rows.ts'
import { button, element } from '../../elements.ts'
import { markdown, patchMarkdown } from '../markdown.ts'
import { copyText } from './copy.ts'
import type { RowContext, RowView } from './types.ts'

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
export function time(stamp: string) {
  const date = new Date(stamp)
  return Number.isFinite(date.getTime()) ? clock.format(date) : ''
}

export function assistant(row: ChatRow, context: RowContext): RowView {
  let text = row.item.type === 'assistant_message' ? row.item.text : ''
  let stamp = row.timestamp
  const body = markdown(text, context, row.id)
  const when = document.createTextNode(time(stamp))
  const actions = element('div', 'actions', copyText(() => text), button('分享', '', undefined, 'share-2', 15), when)
  const node = element('div', 'assistant', body, actions)
  function update(next: ChatRow) {
    if (next.item.type !== 'assistant_message') return
    if (text !== next.item.text) {
      text = next.item.text
      patchMarkdown(body, text, context, next.id)
    }
    if (stamp !== next.timestamp) when.data = time(stamp = next.timestamp)
  }
  return { node, update }
}
