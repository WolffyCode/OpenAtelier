/** Conversation labels owned by the timeline, including the two non-successful historical endings. */
const zh = {
  question: '提问', interrupted: '没做完', disconnected: '后台中途断了，这一轮没做完', process: '过程', elapsed: '用时',
  compacting: '正在压缩上下文', compacted: '已压缩上下文', moved: '从这里换成',
  submitted: '已提交', rejected: '已拒绝的计划', stopped: '已停止', preparing: '准备工作区',
  truncated: '只显示了部分结果', files: '文件数', matches: '匹配数', bytes: '字节数',
}

/** Locale-bound copy used while building a transcript. */
export type TimelineWords = Readonly<Record<keyof typeof zh, string>>

const en: TimelineWords = {
  question: 'Question', interrupted: 'Unfinished', disconnected: 'The backend disconnected before this turn finished', process: 'Process', elapsed: 'Elapsed',
  compacting: 'Compacting context', compacted: 'Context compacted', moved: 'Switched to',
  submitted: 'Submitted', rejected: 'Rejected plan', stopped: 'Stopped', preparing: 'Preparing workspace',
  truncated: 'Only part of the result is shown', files: 'Files', matches: 'Matches', bytes: 'Bytes',
}

/** Copy for the timeline renderer. */
export const timelineDictionaries = { zh, en }
