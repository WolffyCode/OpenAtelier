import type { ChatState } from '../model/index.ts'
import { element, button } from './elements.ts'
import { icon } from './icons.ts'

/** One ordinary single-tab card. Unavailable canvas commands keep their positions. */
export function createFrame(close: () => void) {
  const label = element('span', 'title')
  const badge = element('span', 'statusChip')
  const tab = element('div', 'titleTab', icon('g-chat'), label, badge,
    button('关闭页签', 'tabClose', close, 'general/close', 14))
  const controls = element('div', 'headActions',
    button('固定', 'headButton', undefined, 'general/pin'),
    button('联动', 'headButton', undefined, 'link-chain'),
    button('最大化', 'headButton', undefined, 'max-arrows'),
    button('关闭卡片', 'headButton', close, 'general/close'))
  const head = element('div', 'head', tab, button('添加页签', 'headButton', undefined, 'general/add'), controls)
  const card = element('article', 'card', head)
  let lastStatus = ''
  function update(state: ChatState) {
    const title = state.agent?.title || '新对话'
    if (label.textContent !== title) label.textContent = title
    let status = ''
    if (state.connection === 'oa:offline') status = '不在线'
    else if (state.permissions.length) status = '等你批准'
    else if (state.running) status = '执行中'
    else if (state.sending && !state.agent) status = '正在开'
    else if (state.turn?.type === 'turn_failed') status = '出错'
    if (lastStatus === status) return
    lastStatus = status
    card.dataset.status = status
    badge.replaceChildren()
    if (status && status !== '不在线') badge.append(element('i', 'statusDot'))
    if (status) badge.append(status)
  }
  return { card, update }
}
