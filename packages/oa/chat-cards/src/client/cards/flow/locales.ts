/** Labels for flow. */
const zh = {
  start: '开始', ask: '判断', work: '处理', end: '结果', play: '走一遍', diagram: '流程图', close: '收起', large: '放大看',
  next: '接着', retry: '让它重画', sent: '已让它重画', broken: '第 {line} 行 · {reason}', redraw: '这张图画不出来，重画一张。{reason}',
  empty: '缺少节点', unread: '无法识别', unclosed: '括号没有闭合',
}
const en = {
  start: 'Start', ask: 'Decision', work: 'Process', end: 'Result', play: 'Play', diagram: 'Flowchart', close: 'Close', large: 'Expand',
  next: 'Next', retry: 'Redraw', sent: 'Requested', broken: 'Line {line} · {reason}', redraw: 'Redraw this diagram. {reason}',
  empty: 'Missing nodes', unread: 'Invalid statement', unclosed: 'Unclosed shape',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaFlow: keyof typeof zh }
}

/** Card dictionaries. */
export const flowWords = { zh, en, ja: en, de: en, fr: en, es: en, pt: en, ru: en }
