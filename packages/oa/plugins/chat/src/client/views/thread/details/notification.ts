import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import type { Fields } from './fields.ts'

function eventName(item: ToolCallTimelineItem) {
  switch (item.name) {
    case 'agent_finished': return '做完了'
    case 'agent_errored': return '出错了'
    case 'agent_needs_permission': return '要你批准'
    case 'agent_closed': return '关掉了'
  }
  switch (item.agentMessage?.event) {
    case 'finished': return '做完了'
    case 'errored': return '出错了'
    case 'permission-required': return '要你批准'
    case 'closed': return '关掉了'
  }
}

/** Only interpret the sections following Paseo's status line. Other notices are already plain text. */
function preview(body: string) {
  const heading = /^Agent \S+ \(.*\) (finished|errored|needs permission|was (?:closed|canceled|archived|deleted))\.(?:\n|$)/.exec(body)
  if (!heading) return body
  const [notice = '', reply] = body.split('\n\n<agent-response>\n', 2)
  switch (heading[1]) {
    case 'finished': return reply?.replace(/\n<\/agent-response>$/, '') ?? ''
    case 'errored':
    case 'was canceled': return /^Error: (.*)/m.exec(notice)?.[1] ?? ''
    case 'needs permission': {
      const payload = /\n\n<permission-request>\n([\s\S]*?)\n<\/permission-request>/.exec(notice)?.[1]
      if (!payload) return ''
      try {
        const request: { title?: unknown; name?: unknown } | undefined = JSON.parse(payload)?.request
        if (typeof request?.title === 'string' && request.title.trim()) return request.title
        return typeof request?.name === 'string' ? request.name : ''
      } catch {
        // A malformed notice still has its original text.
        return body
      }
    }
    default: return ''
  }
}

/** A notification label can be a title or an ID. It is never a navigation target. */
export function notification(item: ToolCallTimelineItem) {
  if (item.detail.type !== 'plain_text') return
  const { label, text } = item.detail
  if (item.name === 'change_request_update') return {
    glyph: 'link-chain' as const, title: '合并请求有更新', preview: label ?? text ?? '',
    draw(view: Fields) {
      view.field('网址', label)
      view.block('全文', text)
    },
  }
  const event = eventName(item)
  if (!event) return
  const sender = item.agentMessage?.sender
  const name = sender?.title || label || sender?.id
  const body = item.agentMessage?.text ?? text
  return {
    glyph: 'g-chat' as const, title: (name ? '「' + name + '」' : '') + event, preview: preview(body ?? ''),
    draw(view: Fields) {
      view.field('来源', name)
      view.block('全文', body)
    },
  }
}
