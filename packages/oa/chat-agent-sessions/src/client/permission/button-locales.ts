/** Labels for actions whose semantics are known to the approval card. */
export const buttonLocales = {
  zh: {
    unconfirmed: '刚才的回答不确定送到没有，再答一次', secretOmitted: '上次填的没留，要重新填',
    deny: '拒绝', accept: '只这一次', session: '这个对话里都允许', always: '以后都允许', implement: '按计划做',
    bypass: '按计划做，之后完全访问', auto: '按计划做，之后自动审查',
  },
  en: {
    unconfirmed: 'Your last answer may not have arrived. Answer again.', secretOmitted: 'Your previous entry was not saved. Enter it again.',
    deny: 'Deny', accept: 'Allow once', session: 'Allow for this conversation', always: 'Always allow', implement: 'Implement',
    bypass: 'Implement with full access', auto: 'Implement with automatic review',
  },
}
