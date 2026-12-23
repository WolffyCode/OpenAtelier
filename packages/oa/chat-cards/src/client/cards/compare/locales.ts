/** Labels for compare. */
const zh = {
  drag: '拖着比', side: '并排', overlay: '叠着看', before: '改前', after: '改后', same: '一模一样',
  count: '{n} 处不一样', compare: '改前改后',
}
const en = {
  drag: 'Slide', side: 'Side by side', overlay: 'Overlay', before: 'Before', after: 'After', same: 'Identical',
  count: '{n} differences', compare: 'Before and after',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaCompare: keyof typeof zh }
}

/** Card dictionaries. */
export const compareWords = { zh, en, ja: en, de: en, fr: en, es: en, pt: en, ru: en }
