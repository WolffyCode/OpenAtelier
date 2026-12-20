/** Chinese copy for the conversation card. */
/** Placeholder per editing phase. */
export const placeholders = { draft: '说说要做什么', live: '接着聊', pending: '也可以直接说你想怎么做' }
/** Host and directory labels. */
export const text = {
  local: '本机', host: '电脑', project: '目录', none: '不放项目', chat: '只聊天', search: '搜目录',
  other: '从本机选别的目录…', fixed: '对话开始后不能换位置',
}
/** File and toolbar controls. */
export const labels = { attach: '附件', images: '从电脑选图片…', files: '从电脑选文件…', advanced: '高级配置', unavailable: '高级配置还没做' }
/** Picker headings. */
export const headings = { cli: 'CLI', supplier: '模型提供方', model: '模型', strength: '强度' }
/** Picker messages. */
export const messages = {
  draft: '发第一条之前随便换', nextTurn: '选了马上生效，下一轮就用新的',
  switch: '跟着下一条消息换过去，会新开会话、带上整理过的上下文',
  switchWithoutContext: '跟着下一条消息换过去，会新开会话、不带前面的上下文',
}
/** Picker locked. */
export const locked = '这一家开聊以后不能换'
/** Model and supplier states. */
export const pickerText = {
  search: '搜模型',
  unavailable: '用不了',
  defaultItem: '默认',
  refresh: '重新检测',
  loading: '加载中…',
  empty: '没有能用的 CLI',
  official: '官方',
  missing: '找不到这个模型提供方',
}

/** Permission presets and confirmation. */
export const modeText = {
  name: '模式 ', title: (name: string) => '切到「' + name + '」？', cancel: '取消', change: '切换',
}

/** Display names for built-in preset keys when the host sends only a key. */
export const presetNames = new Map<string, string>([
  ['read-only', '只读'], ['workspace-write', '工作区内修改'], ['danger-full-access', '完全放行'],
])
