import type { ChatRow } from '../rows.ts'
import { element } from '../../elements.ts'
import { icon } from '../../icons.ts'
import type { RowView } from './types.ts'

/** Only a completed record certifies that compaction finished. */
export function compaction(row: ChatRow): RowView {
  const label = document.createTextNode('')
  const node = element('div', 'compaction', icon('activity', 14), label)
  function update({ item, compacting }: ChatRow) {
    if (item.type !== 'compaction') return
    const title = item.status === 'completed' ? '上下文已压缩' : compacting ? '正在压缩上下文' : '上下文压缩未收到结束记录'
    const parts = [title]
    if (item.trigger) parts.push(item.trigger === 'auto' ? '自动' : '手动')
    if (item.preTokens !== undefined) parts.push('压缩前 ' + item.preTokens.toLocaleString('zh-CN') + ' tokens')
    label.data = parts.join(' · ')
  }
  update(row)
  return { node, update }
}
