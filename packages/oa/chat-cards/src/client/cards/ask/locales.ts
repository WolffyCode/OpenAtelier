/** Questionnaire labels and answer summary. */
const zh = {
  pending: '还差 {n} 个要你定', defaults: '另 {n} 个先替你选好了，不对再改', readyTitle: '都选好了', edit: '改', ready: '选好了', missing: '还差 {n} 个', send: '发出去', sent: '已发送', own: '都不合适，自己写一句', recommend: '推荐', reply: '就按这 {n} 条做。' }
const en = {
  pending: '{n} questions left', defaults: '{n} preselected', readyTitle: 'Ready', edit: 'Edit', ready: 'Done', missing: '{n} remaining', send: 'Send', sent: 'Sent', own: 'Write an answer', recommend: 'Recommended', reply: 'Use these {n} answers.' }
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaQuestions: keyof typeof zh }
}

/** Form words. */
export const askWords = { zh, en, es: en, fr: en, de: en, pt: en, ru: en, ja: en }
