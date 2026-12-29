import { element as el, icon } from '@openatelier/frontend-ui-base'
import { button, type Panels } from './panel.ts'

export function notices(panels: Panels, anchor: HTMLElement) {
  const header = el('header', '', '通知中心', button('关闭', panels.close, 'general/close'))
  const empty = el('div', 'oa-notice-empty', icon('toolwindows/notifications', 24), el('b', '', '没有通知'))
  const box = el('section', 'oa-panel oa-notice-center', header, empty)
  box.dataset.oaNoticeCenter = ''
  panels.open('oa:app.notifications', box, anchor)
}
