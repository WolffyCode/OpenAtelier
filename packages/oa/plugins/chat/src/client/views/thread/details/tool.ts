import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { fields, type Fields } from './fields.ts'
import { fold } from './fold.ts'
import { fetchResult } from './fetch.ts'
import { toolContent } from './unknown.ts'
import { notification } from './notification.ts'
import { heartbeat } from './heartbeat.ts'
import { shell } from './shell.ts'
import { edit, read, write } from './files.ts'
import { search } from './search.ts'
import type { RowContext, RowView } from './types.ts'
import type { ChatRow } from '../rows.ts'

const verbs = { read: '读取', edit: '编辑', write: '写入', shell: '运行命令', search: '搜索' }
const status = { completed: '已完成', running: '执行中', failed: '失败', canceled: '已停止' }

/** What the closed row says. A tool without a drawing of its own goes by its name. */
export function describeTool({ name, status: state, detail }: ToolCallTimelineItem) {
  switch (detail.type) {
    case 'fetch': return {
      label: state === 'completed' ? '已抓取' : '抓取 · ' + status[state],
      text: detail.url.replace(/^https?:\/\//i, ''),
    }
    case 'plain_text': return { label: (detail.label || name) + ' · ' + status[state], text: detail.text ?? '' }
    case 'read':
    case 'write':
    case 'edit':
    case 'shell':
    case 'search': {
      const verb = verbs[detail.type]
      const text = detail.type === 'shell' ? detail.command : detail.type === 'search' ? detail.query : detail.filePath
      return { label: state === 'completed' ? '已' + verb : verb + ' · ' + status[state], text }
    }
    default: return state === 'failed' ? { label: name + ' · 失败', text: '' } : { label: name, text: status[state] }
  }
}

export function tool(first: ToolCallTimelineItem, context: RowContext): RowView {
  let current = first
  let view: Fields | undefined
  let delivery = notification(first) ?? heartbeat(first)
  const glyph = first.detail.type === 'shell' ? 'terminal' : first.detail.type === 'fetch' ? 'link-chain' : 'file-text'
  const panel = fold(delivery?.glyph ?? glyph, (body) => {
    view ??= fields(context)
    view.begin(body)
    const { detail, error } = current
    if (delivery) delivery.draw(view)
    else switch (detail.type) {
      case 'fetch': fetchResult(detail, view); break
      case 'unknown':
      case 'plain_text': toolContent(detail, view); break
      case 'shell': shell(detail, view); break
      case 'read': read(detail, view); break
      case 'write': write(detail, view); break
      case 'edit': edit(detail, view); break
      case 'search': search(detail, view, current.status === 'completed'); break
      default: view.block('详情', detail)
    }
    if (error != null) view.block('错误', error)
    view.end()
  })
  if (first.detail.type === 'fetch') panel.node.classList.add('detail-fetch')
  function paint(item: ToolCallTimelineItem) {
    if (current !== item) delivery = notification(item) ?? heartbeat(item)
    current = item
    panel.node.dataset.status = item.status
    if (delivery) {
      const state = item.status === 'completed' ? '' : ' · ' + status[item.status]
      panel.update(delivery.title + state, delivery.preview)
      return
    }
    const { label, text } = describeTool(item)
    panel.update(label, text)
  }
  paint(first)
  return { node: panel.node, update({ item }: ChatRow) { if (item.type === 'tool_call') paint(item) } }
}
