import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { diffView } from '../diff.ts'
import type { Fields } from './fields.ts'

type Detail<T> = Extract<ToolCallTimelineItem['detail'], { type: T }>

/** What the agent got then, never the file as it is now. */
export function read({ filePath, content, offset, limit }: Detail<'read'>, view: Fields) {
  view.path('文件', filePath, offset)
  view.field('起始行', offset)
  view.field('最多行数', limit)
  view.block('内容', content, '空文件')
}

export function write({ filePath, content }: Detail<'write'>, view: Fields) {
  view.path('文件', filePath)
  view.block('写入的内容', content, '空文件')
}

export function edit(detail: Detail<'edit'>, view: Fields) {
  const { filePath, unifiedDiff, oldString, newString } = detail
  view.path('文件', filePath)
  const isReported = [unifiedDiff, oldString, newString].some(text => text !== undefined)
  // The same change can be reported again as the tool ends. Then an unfolded one stays unfolded.
  if (isReported) view.part('改动', JSON.stringify([unifiedDiff, oldString, newString]), () => diffView(detail))
}
