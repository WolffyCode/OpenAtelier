/** Labels for results. */
const zh = {
  repeat: '再跑一遍', stop: '停', manual: '你重跑的', unavailable: '没有拿到新的测试结果', stopped:'停了',
  passed: '通过', skipped: '跳过', failed: '没过', waiting: '没轮到', running: '正在跑', warning: '建议改', merged: '已合并',
  tests: '{n} 个没过', success: '{n} 个全过', checks: '{n} 处必须改', hints: '{n} 处建议改', clean: '没有问题',
  all: '全部', seeAll: '看每一个', close: '收起', fix: '让它修', fixAll: '全部改', fixOne: '改这一处', sent: '已让它修',
  repair: '把没过的 {n} 个修了，修完再跑一遍。', repairAll: '这 {n} 处都改了，从最要紧的开始。', one: '改这一处：{name}',
  retry: '重跑没过的', rerun: '重跑这一个', again: '只重跑没过的 {n} 个。', single: '只重跑这一个：「{name}」。', asked: '已请求',
  ignore: '忽略', restore: '恢复', must: '必须改', ok: '没问题', ours: '我们的代码', lib: '库里的代码', external: '没有我们的代码',
  cause: '错在这里', copy: '复制整段', copied: '已复制', stackFix: '修这个错：{name}。', open: '打开文件', opened: '已打开',
  openLine: '打开第 {n} 行', expected: '应为', actual: '实际', recheck: '再查一遍', organize: '{n} 处要整理',
  auto: '自动改 {n} 处', autoFix: '能自动改的 {n} 处都改掉，剩下的列给我。', rule: '改这一类', ruleFix: '把「{name}」这一类都改了。',
  rest: '其余 {n} 个通过', more: '还有 {n} 个文件全过',
}
const en = {
  repeat: 'Run again', stop: 'Stop', manual: 'Your run', unavailable: 'No fresh result', stopped:'Stopped',
  passed: 'Passed', skipped: 'Skipped', failed: 'Failed', waiting: 'Waiting', running: 'Running', warning: 'Warning', merged: 'Merged',
  tests: '{n} failed', success: '{n} passed', checks: '{n} required', hints: '{n} suggestions', clean: 'No issues',
  all: 'All', seeAll: 'Show all', close: 'Collapse', fix: 'Fix', fixAll: 'Fix all', fixOne: 'Fix this', sent: 'Requested',
  repair: 'Fix the {n} failures and rerun.', repairAll: 'Fix all {n}, most urgent first.', one: 'Fix {name}',
  retry: 'Retry failed', rerun: 'Retry this', again: 'Rerun the {n} failures.', single: 'Rerun only “{name}”.', asked: 'Requested',
  ignore: 'Ignore', restore: 'Restore', must: 'Required', ok: 'OK', ours: 'Project', lib: 'Libraries', external: 'No project frames',
  cause: 'Error here', copy: 'Copy trace', copied: 'Copied', stackFix: 'Fix this error: {name}.', open: 'Open file', opened: 'Opened',
  openLine: 'Open line {n}', expected: 'Expected', actual: 'Actual', recheck: 'Check again', organize: '{n} findings',
  auto: 'Auto-fix {n}', autoFix: 'Apply {n} automatic fixes and list the rest.', rule: 'Fix rule', ruleFix: 'Fix all “{name}” findings.',
  rest: '{n} more passed', more: '{n} more files passed',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaResults: keyof typeof zh }
}

/** Card dictionaries. */
export const resultsWords = { zh, en, ja: en, de: en, fr: en, es: en, pt: en, ru: en }
