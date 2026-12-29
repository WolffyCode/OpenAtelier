import { element, icon } from '@openatelier/frontend-ui-base'

/** Availability is reported by the component that owns the data. A refused read does not imply archival. */
export type Unavailable =
  | { kind: 'no-plugin' | 'needs-plugin'; label: string }
  | { kind: 'broken-state' | 'missing' }
  | { kind: 'not-supported-yet'; reason: string }
  | { kind: 'plugin-disabled'; official: boolean; label: string }
  | { kind: 'failed' }

function unsupported(detail: string) {
  return { glyph:'general/hide', title:'这一版还画不了这种内容', detail }
}

export function explanation(reason: Unavailable, label: string) {
  switch (reason.kind) {
    case 'plugin-disabled':
    case 'no-plugin':
      if (reason.kind === 'plugin-disabled' && reason.official) {
        return unsupported('「'+reason.label+'」插件已停用')
      }
      return { glyph:'nodes/plugin', title:'没有这个插件：「'+reason.label+'」', detail:'里面的东西还在，装回来就能接着用' }
    case 'needs-plugin':
      return { glyph:'nodes/plugin', title:'「'+reason.label+'」插件被卸掉了', detail:'里面的东西还在，装回来就能接着用' }
    case 'broken-state':
      return { glyph:'status/warning', title:'存的状态对不上这一版的格式', detail:'「'+label+'」插件升级过，原来的东西没动' }
    case 'missing':
      return { glyph:'general/search', title:label+'找不到了', detail:'可能在别的设备上删了，或者后台重装过' }
    case 'not-supported-yet':
      return unsupported(reason.reason)
    case 'failed':
      return { glyph:'status/warning', title:'没建成，请重试', detail:'这一步没成，可以再试一次' }
  }
}

/** Keep the tab addressable while the component cannot open. */
export function unavailablePlate(why: Unavailable, glyph: string, label: string, only: boolean,
  close: () => void, recover?: { label:string;run():void }) {
  const words = explanation(why,label)
  const closing = element('button','cannotOpenButton',only ? '关闭卡片' : '关闭页签')
  closing.onclick = close
  const actions = element('span','cannotOpenActions',closing)
  if (recover) {
    const retry = element('button','cannotOpenPrimary',recover.label)
    retry.onclick = recover.run
    actions.prepend(retry)
  }
  const badge = element('span','cannotOpenBadge',icon(words.glyph,12))
  badge.toggleAttribute('data-danger',why.kind === 'failed')
  const plate = element('div','cannotOpen',
    element('span','cannotOpenPlate',icon(glyph,24),badge),
    element('strong','cannotOpenTitle',words.title),element('span','cannotOpenReason',words.detail),actions)
  plate.role = 'status'
  plate.dataset.oaCannotOpen = why.kind
  return plate
}

export function archivedStrip() {
  const label = element('span','statusStripText','这个对话归档了，只能看')
  const strip = element('div','statusStrip archivedStrip',icon('oi/general/archive',14),label)
  strip.role = 'status'
  strip.dataset.oaStatusStrip = 'archived'
  return strip
}
