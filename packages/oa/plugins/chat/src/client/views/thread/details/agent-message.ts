import { button, element } from '../../elements.ts'
import { icon } from '../../icons.ts'
import { time } from './assistant.ts'
import { copyText } from './copy.ts'
import { setText } from './fold.ts'
import type { ChatRow } from '../rows.ts'
import type { RowContext, RowView } from './types.ts'

export function agentMessage(row: ChatRow, context: RowContext): RowView {
  const source = element('div', 'message-source')
  const text = document.createTextNode('')
  const stamp = document.createTextNode('')
  const actions = element('div', 'actions', stamp, copyText(() => text.data))
  const node = element('div', 'userRow', source, element('div', 'bubble', text), actions)
  function update({ item, timestamp }: ChatRow) {
    if (item.type !== 'tool_call' || !item.agentMessage) return
    const { sender, text: body } = item.agentMessage
    const label = '「' + (sender.title || sender.id) + '」'
    // The shell opens on this tab's host. A remote ID cannot address a local agent.
    const local = () => !sender.serverId || context.serverId === sender.serverId
    const name = local() && context.actions?.openAgent
      ? button(label, 'detail-link', async () => {
        try {
          const open = context.actions?.openAgent
          if (!open || !local()) throw new Error('来源对话暂时打不开')
          await open(sender.id)
          name.title = label
          delete name.dataset.failed
        } catch (error) {
          name.title = '没打开 · ' + (error instanceof Error ? error.message : String(error))
          name.dataset.failed = ''
        }
      }) : element('span', '', label)
    source.replaceChildren(icon('g-chat', 14), '由', name, '发来')
    setText(text, body)
    stamp.data = time(timestamp)
  }
  update(row)
  return { node, update }
}
