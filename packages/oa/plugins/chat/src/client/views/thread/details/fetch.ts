import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import type { Fields } from './fields.ts'

/** Show the recorded response, including non-2xx bodies. Never repeat the request. */
export function fetchResult(detail: Extract<ToolCallTimelineItem['detail'], { type: 'fetch' }>, view: Fields) {
  view.field('网址', detail.url)
  view.block('提示', detail.prompt)
  const status = [detail.code, detail.codeText].filter(value => value !== undefined && value !== '').join(' ')
  if (status) view.field('状态', status)
  view.field('字节数', detail.bytes)
  view.field('用时', detail.durationMs === undefined ? undefined : detail.durationMs + ' 毫秒')
  view.block('返回内容', detail.result, '没有返回内容')
}
