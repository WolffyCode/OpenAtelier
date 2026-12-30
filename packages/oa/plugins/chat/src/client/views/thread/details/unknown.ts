import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import type { Fields } from './fields.ts'

type Detail = Extract<ToolCallTimelineItem['detail'], { type: 'unknown' | 'plain_text' }>

export function toolContent(detail: Detail, view: Fields) {
  if (detail.type === 'unknown') {
    view.block('输入', detail.input)
    view.block('输出', detail.output)
  } else {
    view.block('进度', detail.text)
  }
}
