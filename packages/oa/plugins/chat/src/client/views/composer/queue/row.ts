import type { QueueSnapshot } from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ComposerCommands } from '../../../model/types.ts'
import { button, element } from '../../elements.ts'
import { icon } from '../../icons.ts'
import { thumbnail } from '../attachments/preview.ts'

export type Item = NonNullable<QueueSnapshot['data']>['items'][number]

function source(sender: Item['sender']) {
  if (sender.kind === 'user') return ''
  if (sender.kind === 'change_request_update') return '合并请求有更新'
  const title = '「' + (sender.title || sender.agentId) + '」'
  if (sender.kind === 'agent_message') return '由' + title + '发来'
  const event = { finished: '已完成', errored: '出错了', 'permission-required': '要你批准', closed: '关掉了' }
  return title + event[sender.event]
}

function files(item: Item, signal: AbortSignal, chat?: ChatTabCommands) {
  const marks = element('div', 'queue-files')
  for (const file of item.attachments ?? []) {
    const name = file.type === 'uploaded_file' ? file.fileName : file.type
    const slot = element('div', 'queue-file', icon('file-text', 13), element('span', '', name))
    slot.title = name
    if (file.type === 'uploaded_file' && file.role === 'image' && chat) {
      void thumbnail(chat, { attachmentId: file.id }, name, slot, signal)
    }
    marks.append(slot)
  }
  return marks
}

export function queueRow(item: Item, commands: ComposerCommands, send: (id: string) => void, chat?: ChatTabCommands) {
  const { id, sender } = item
  const controller = new AbortController()
  const lead = element('span', 'queue-lead', icon('g-chat'))
  const root = element('div', 'queue-row', lead)
  const text = sender.kind === 'change_request_update' ? sender.url : item.text
  const body = element('div', 'queue-body')
  const label = source(sender)
  if (label) {
    body.append(element('span', 'queue-from', icon(sender.kind === 'change_request_update' ? 'link-chain' : 'g-chat', 14), label))
  }
  if (item.providerSwitch) body.append(element('span', 'queue-from', '切换到 ' + item.providerSwitch.provider))
  if (item.attachments?.length) body.append(files(item, controller.signal, chat))
  body.append(text)
  body.title = [label, text].filter(Boolean).join(' ')
  root.append(body)
  if (item.state === 'dispatching') root.append(element('span', 'queue-sending', '发送中…'))
  const edit = sender.kind === 'user' && !item.providerSwitch && !item.attachments?.some(a => a.type !== 'uploaded_file')
    ? button('编辑排队消息', '', () => { void commands.editQueued?.(id) }, 'square-pen', 14) : null
  const remove = button('删除排队消息', '', () => { void commands.removeQueued?.(id) })
  remove.replaceChildren(element('span', 'queue-trash'))
  const promote = button('插话发送', '', () => send(id), 'arrow-up', 15)
  if (edit) root.append(edit)
  root.append(remove, promote)

  function lock(busy: boolean, occupied: boolean) {
    const disabled = busy || item.state === 'dispatching'
    if (edit) {
      edit.disabled = disabled || occupied || !commands.editQueued
      edit.title = occupied ? '输入框里还有没发的' : '编辑排队消息'
    }
    remove.disabled = disabled || !commands.removeQueued
    promote.disabled = disabled || !commands.sendQueuedNow
  }
  return { item, root, lead, lock, dispose: () => controller.abort() }
}
