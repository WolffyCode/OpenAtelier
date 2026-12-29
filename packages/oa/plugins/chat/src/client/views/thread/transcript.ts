import { displayRows, type ChatRow } from './rows.ts'
import type { ChatState } from '../../model/index.ts'
import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { button, copy, element } from '../elements.ts'
import { icon } from '../icons.ts'
import { markdown } from './markdown.ts'

const verbs = { read: '读取', edit: '编辑', write: '写入', shell: '运行命令', search: '搜索' }
const status = { completed: '已完成', running: '执行中', failed: '失败', canceled: '已停止' }

export function describeTool(item: ToolCallTimelineItem) {
  const info = item.detail
  switch (info.type) {
    case 'read':
    case 'write':
    case 'edit':
    case 'shell':
    case 'search': {
      const verb = verbs[info.type]
      const text = info.type === 'shell' ? info.command : info.type === 'search' ? info.query : info.filePath
      const label = item.status === 'completed' ? '已' + verb : verb + ' · ' + status[item.status]
      return { label, text }
    }
    default: return { label: item.name, text: status[item.status] }
  }
}

function time(row: ChatRow) {
  const date = new Date(row.timestamp)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function render(row: ChatRow) {
  const item = row.item
  switch (item.type) {
    case 'user_message':
      return element('div', 'userRow', element('div', 'bubble', item.text),
        element('div', 'actions', time(row), copy(item.text), button('回退', '', undefined, 'rotate-ccw', 15)))
    case 'assistant_message':
      return element('div', 'assistant', markdown(item.text), element('div', 'actions',
        copy(item.text), button('分享', '', undefined, 'share-2', 15), time(row)))
    case 'tool_call': {
      const { label, text } = describeTool(item)
      return element('div', 'tool', icon(item.detail.type === 'shell' ? 'terminal' : 'file-text', 14),
        label, ' · ', element('span', '', text))
    }
    case 'notification':
    case 'error': return element('p', item.type, item.message)
    case 'reasoning': return element('div', 'tool', '思考')
    default: return element('div', 'tool', '暂不支持的记录 · ' + item.type)
  }
}

/** Retain DOM nodes for unchanged native entries, including when earlier items are filled in. */
export function transcript() {
  const column = element('div', 'column')
  const root = element('main', 'transcript', column)
  const nodes = new Map<string, { row: ChatRow; node: HTMLElement }>()
  let rows: readonly ChatRow[] | undefined
  let turn: ChatState['timeline']['turn'] | undefined
  let running = false
  const summary = element('div', 'summary')
  const activity = element('div', 'activity')
  activity.setAttribute('role', 'status')
  column.append(activity)
  // A projection can replace a streaming node. Track the first visible surviving
  // row by its model key, then measure its actual displacement after reconciliation.
  function readingAnchor(live: ReadonlySet<string>) {
    const viewport = root.getBoundingClientRect()
    for (const row of rows ?? []) {
      if (!live.has(row.id)) continue
      const rect = nodes.get(row.id)!.node.getBoundingClientRect()
      if (rect.top >= viewport.bottom) break
      if (rect.bottom > viewport.top) return { id: row.id, top: rect.top }
    }
  }

  function update(state: ChatState, pinned: boolean) {
    const current = displayRows(state.timeline.pages, state.timeline.live)
    const completed = state.timeline.turn?.type === 'turn_completed' && !state.timeline.running
    let anchor: ReturnType<typeof readingAnchor>
    if (rows !== current || turn !== state.timeline.turn || running !== state.timeline.running) {
      const live = new Set(current.map(row => row.id))
      if (!pinned) anchor = readingAnchor(live)
      summary.remove()
      for (const [id, entry] of nodes) {
        if (live.has(id)) continue
        entry.node.remove()
        nodes.delete(id)
      }
      let next: ChildNode | null = column.firstChild
      for (const row of current) {
        let entry = nodes.get(row.id)
        if (entry?.row !== row) {
          const node = render(row)
          if (entry) {
            if (entry.node === next) next = node
            entry.node.replaceWith(node)
          }
          entry = { row, node }
          nodes.set(row.id, entry)
        }
        if (entry.node !== next) column.insertBefore(entry.node, next)
        next = entry.node.nextSibling
      }
      const last = current.at(-1)
      if (completed && last && last.item.type === 'assistant_message' && state.timeline.turn?.type === 'turn_completed' &&
          last.turnId && state.timeline.turn.turnId === last.turnId) {
        const duration = (state.timeline.turn.metrics ?? last.turnMetrics)?.find(metric => metric.label === '用时')
        summary.textContent = '已完成'
        if (duration) summary.append('，用时 ', element('span', 'duration', duration.value))
        nodes.get(last.id)?.node.before(summary)
      }
      turn = state.timeline.turn
      running = state.timeline.running
      rows = current
    }
    const message = currentActivity(state)
    if (activity.textContent !== message) activity.textContent = message
    if (pinned) root.scrollTop = root.scrollHeight
    else if (anchor) {
      const shift = nodes.get(anchor.id)!.node.getBoundingClientRect().top - anchor.top
      const scale = root.getBoundingClientRect().height / root.offsetHeight
      if (shift && scale > 0) root.scrollTop += shift / scale
    }
  }
  return { root, update, following: () => root.scrollHeight - root.clientHeight - root.scrollTop <= 8 }
}

export function currentActivity(state: ChatState) {
  if (state.session.connection !== 'oa:ready') return ''
  if (state.composer.stopping) return '正在停止…'
  if (state.requests.pending.length) return '等你在下面处理'
  if (state.timeline.running) return '工作中 ···'
  if (state.timeline.turn?.type === 'turn_failed') return '本轮失败 · ' + state.timeline.turn.error
  if (state.timeline.turn?.type === 'turn_canceled') return '已停止'
  if (state.session.agent?.status === 'error') return '本轮失败'
  return ''
}
