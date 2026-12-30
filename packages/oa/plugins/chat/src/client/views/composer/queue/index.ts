import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ChatState, ChatViewModel, ComposerState } from '../../../model/types.ts'
import { hasTwoDrafts } from '../../../model/composer/index.ts'
import { button, element } from '../../elements.ts'
import { icon } from '../../icons.ts'
import { queueRow } from './row.ts'

export { queueStyles } from './styles.ts'

export function queueBar(model: ChatViewModel, chat?: ChatTabCommands, onSend?: () => void) {
  const commands = model.commands.composer
  const rows = new Map<string, ReturnType<typeof queueRow>>()
  const list = element('div', 'queue-list')
  const heading = button('排队消息', 'queue-heading', () => {
    collapsed = !collapsed
    expand()
  })
  const error = element('div', 'queue-error')
  error.setAttribute('role', 'status')
  const root = element('div', 'queue-bar', heading, error, list)
  root.hidden = true
  let collapsed = false
  let disposed = false
  let previous: ComposerState['queue']
  let occupied = false

  function expand() {
    list.hidden = !heading.hidden && collapsed
    heading.setAttribute('aria-expanded', String(!list.hidden))
  }

  async function send(id: string) {
    const accepted = await commands.sendQueuedNow?.(id).catch(() => false)
    if (accepted && !disposed) onSend?.()
  }

  function update({ composer }: ChatState) {
    const { queue, text, attachments } = composer
    const blocked = !!(text || attachments.length || hasTwoDrafts(composer))
    if (disposed || (queue === previous && blocked === occupied)) return
    const changed = queue !== previous
    previous = queue
    occupied = blocked
    const failed = queue?.status === 'error'
    const retrying = queue?.status === 'retrying'
    const data = failed || retrying ? null : queue?.data
    const items = data?.items ?? []
    const held = !!data?.meta.held
    if (changed) {
      root.hidden = !items.length && !failed && !retrying
      error.hidden = !failed && !retrying
      error.replaceChildren()
      if (failed || retrying) {
        const message = retrying ? '正在重试…' : '排队的消息没读出来'
        const detail = element('span', 'queue-detail', queue.error?.message ?? '')
        detail.title = detail.textContent
        error.append(icon('g-chat'), element('strong', '', message), detail)
        if (failed) error.append(button('重试', '', commands.retryQueue))
      }
      heading.hidden = !items.length || (!held && items.length === 1)
      heading.replaceChildren()
      if (!heading.hidden) {
        const count = items.length + ' 条排队消息'
        heading.title = count
        heading.setAttribute('aria-label', count)
        heading.append(held ? element('span', 'queue-pause') : icon('g-chat'), element('strong', '', count))
        if (held) heading.append(element('span', 'queue-detail', '停着，发一句就接着发'))
        heading.append(icon('chevron-down', 14))
      }
      if (root.hidden) collapsed = false
      expand()
      const current = new Set(items)
      for (const [id, row] of rows) {
        if (current.has(row.item)) continue
        row.dispose()
        row.root.remove()
        rows.delete(id)
      }
    }
    items.forEach((item, index) => {
      const row = rows.get(item.id) ?? queueRow(item, commands, send, chat)
      rows.set(item.id, row)
      row.lock(!!queue?.pending.has(item.id), occupied)
      row.lead.hidden = !heading.hidden
      const at = list.children.item(index)
      if (at !== row.root) list.insertBefore(row.root, at)
    })
  }

  function dispose() {
    disposed = true
    for (const row of rows.values()) row.dispose()
    rows.clear()
    root.remove()
  }
  return { root, update, dispose }
}
