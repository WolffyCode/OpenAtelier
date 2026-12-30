import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import type { Fields } from './fields.ts'

export function shell(detail: Extract<ToolCallTimelineItem['detail'], { type: 'shell' }>, view: Fields) {
  view.block('命令', detail.command, '没有命令内容')
  view.field('执行目录', detail.cwd)
  view.block('输出', detail.output, '没有输出')
  view.field('退出码', detail.exitCode === null ? '未提供' : detail.exitCode)
}
