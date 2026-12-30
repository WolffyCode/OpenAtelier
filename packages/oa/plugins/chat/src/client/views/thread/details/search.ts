import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import type { Fields } from './fields.ts'

type Detail = Extract<ToolCallTimelineItem['detail'], { type: 'search' }>

function counted({ numFiles, numMatches, truncated }: Detail, isEmpty: boolean) {
  // A CLI that answers in text gets 0 files from Paseo, whatever it found.
  const hasFileCount = numFiles !== undefined && (numFiles > 0 || isEmpty)
  const parts = [
    numMatches !== undefined && numMatches + ' 处匹配', hasFileCount && numFiles + ' 个文件', truncated && '只拿到一部分',
  ].filter(part => part !== false && part !== undefined)
  return parts.length ? parts.join(' · ') : undefined
}

function took({ durationMs, durationSeconds }: Detail) {
  const seconds = durationSeconds ?? (durationMs === undefined ? undefined : durationMs / 1000)
  return seconds === undefined ? undefined : Number(seconds.toFixed(2)) + ' 秒'
}

export function search(detail: Detail, view: Fields, isDone: boolean) {
  const { query, content, filePaths = [], webResults = [], annotations = [] } = detail
  view.field('查询', query)
  const isEmpty = !content && !filePaths.length && !webResults.length && !annotations.length
  view.field('结果', counted(detail, isEmpty))
  view.field('用时', took(detail))
  if (content) view.block('内容', content)
  view.list('文件', filePaths.map(path => ({ text: path, address: path })))
  view.list('网页', webResults.map(({ title, url }) => ({ text: title || url, address: url })))
  if (annotations.length) view.block('说明', annotations.join('\n\n'))
  const isNothingFound = detail.numFiles === 0 || detail.numMatches === 0
  if (isDone && isEmpty) view.field('内容', isNothingFound ? '没有搜到' : '没有给出结果')
}
