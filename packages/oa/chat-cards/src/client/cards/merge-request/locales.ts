/** Labels for merge. */
const zh = {
  closed: '已经关了', merged: '已经合了', pending: '检查还在跑', unable: '还不能合', ready: '可以合了', unavailable: '查不到现在怎样',
  merging: '正在合并', rerunning: '正在重跑', merge: '合并', rerun: '重跑没过的检查', page: '打开网页', sent:'已发送', fix:'让它修',
  approved:'同意', changes:'要改', noReview:'还没人审', conflict:'跟 {branch} 有冲突', clear:'跟 {branch} 没有冲突',
  passed:'{n} 项通过了', failed:'{n} 项检查没过', undo:'撤回这次合并', revert:'撤回 #{n} 的合并。',
  help:'把 #{n} 没过的检查和审查意见处理好，改完推上去。', resolve:'把跟 {branch} 的冲突解了，解完推上去。',
  ask:'把 #{n} 合进 {branch}？', method:'合并方式 {method}', note:'合了以后还能撤回。', fallback:'把 #{n} 合了。', unknown:'请打开网页确认操作结果。',
}
const en = {
  closed:'Closed', merged:'Merged', pending:'Checks running', unable:'Cannot merge yet', ready:'Ready', unavailable:'Status unavailable',
  merging:'Merging', rerunning:'Rerunning', merge:'Merge', rerun:'Rerun failed checks', page:'Open page', sent:'Sent', fix:'Fix',
  approved:'Approved', changes:'Changes requested', noReview:'No reviews yet', conflict:'Conflict with {branch}', clear:'Clean against {branch}',
  passed:'{n} passed', failed:'{n} failed', undo:'Revert', revert:'Revert the merge of #{n}.',
  help:'Resolve failures and feedback on #{n} and push.', resolve:'Resolve conflicts with {branch} and push.',
  ask:'Merge #{n} into {branch}?', method:'Method: {method}', note:'You can revert later.', fallback:'Merge #{n}.', unknown:'Check status online.',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaMerge: keyof typeof zh }
}

/** Card dictionaries. */
export const mergeWords = { zh, en, ja: en, de: en, fr: en, es: en, pt: en, ru: en }
