/** Labels for bench. */
const zh = {
  before: '改前', after: '改后', flat: '没有变化', slow: '慢了', fast: '快了', smaller: '小了', larger: '大了', up: '高了', down: '低了',
  faster: '{n} 项都快了', better: '{n} 项变好', same: '{n} 项没变', fix: '修这一项', sent: '已让它修',
  repair: '把「{name}」{change}的部分修回来。', trial: '第 {n} 遍',
}
const en = {
  before: 'Before', after: 'After', flat: 'No change', slow: 'Slower', fast: 'Faster', smaller: 'Smaller', larger: 'Larger',
  up: 'Higher', down: 'Lower', faster: '{n} faster', better: '{n} improved', same: '{n} unchanged', fix: 'Fix this', sent: 'Requested',
  repair: 'Fix the regression in {name} ({change}).', trial: 'Run {n}',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaBench: keyof typeof zh }
}

/** Card dictionaries. */
export const benchWords = { zh, en, ja: en, de: en, fr: en, es: en, pt: en, ru: en }
