import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import type { Fields } from './fields.ts'

const heading = /^Schedule (?:".*" )?fired \(id=[^\s,]+, run=[^\s)]+\)\.(?:\n|$)/

/** Paseo reports the schedule body, but need not supply a task name. */
export function heartbeat(item: ToolCallTimelineItem) {
  if (item.name !== 'heartbeat' || item.detail.type !== 'plain_text') return
  const { label, text } = item.detail
  return {
    glyph: 'activity' as const, title: '定时发来', preview: text?.replace(heading, '') ?? '',
    draw(view: Fields) {
      view.field('来源', label)
      view.block('全文', text)
    },
  }
}
