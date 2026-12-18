/**
 * The notices' drawing (E3, S11 2.7, 2.8): the bell on the bars with the line rolling out of it, and the notice center
 * opened off the bell. Everything shown comes from `ctx.noticeCenter`; this only draws it and sends what the user does.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import type { ContentPlace } from '@openatelier/canvas/client/contract'
import type { NoticeCenterService, NoticeKey, NoticeRoll } from '../../contract.ts'
import { Bell, BELL_ICON } from './Bell.tsx'
import { centerPanelStore } from './center-panel.ts'
import { dictionaries, type NoticeCenterLocaleKey } from './locales.ts'
import { NoticeCenter } from './NoticeCenter.tsx'

/** The notice center's copy namespace. */
export const NOTICE_CENTER_LOCALE = 'oaNoticeCenter'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The notice center, the bell and the line rolling out of it. */
    oaNoticeCenter: NoticeCenterLocaleKey
  }
}

/**
 * Register the bell and the notice center; the notices plugin calls this once its center is provided.
 * @param ctx - the plugin context, with the slots, the bar buttons and the locale injected.
 * @param center - the notices as they are drawn: the plugin's own `ctx.noticeCenter`.
 * @returns take them all away again.
 */
export function registerNoticeUi(ctx: Context, center: NoticeCenterService): () => void {
  const releaseLocale = ctx.locale.register(NOTICE_CENTER_LOCALE, dictionaries)
  const panel = centerPanelStore()
  // One notice goes where it points, opening the center when its Session is open in several cards; several open it.
  const openRoll = (roll: NoticeRoll, bell: HTMLElement) => {
    const [only] = roll.notices
    center.dismissRoll()
    if (only === undefined || roll.notices.length > 1) {
      panel.toggle(bell)
      return
    }
    center.open(only.key).then((opening) => {
      if (opening.kind === 'choose') panel.toggle(bell)
    }).catch((error: unknown) => { console.error('notices: opening a notice failed', error) })
  }
  const releaseBell = ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
    name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.notifications, locale: NOTICE_CENTER_LOCALE,
    inject: () => ({
      toggleCenter: panel.toggle,
      openRoll,
      runAction: (key: NoticeKey, actionId: string) => { center.runAction(key, actionId) },
      holdRoll: (isHeld: boolean) => { center.holdRoll(isHeld) },
      hooks: { unread: center.unread, rolling: center.rolling, centerPanel: panel.store },
    }),
  }, Bell))
  const releaseCenter = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'notices.center', locale: NOTICE_CENTER_LOCALE,
    inject: () => ({
      close: panel.close,
      markRead: (key: NoticeKey) => { center.markRead(key) },
      markAllRead: () => { center.markAllRead() },
      clear: (key: NoticeKey) => { center.clear(key) },
      clearRead: () => center.clearRead(),
      runAction: (key: NoticeKey, actionId: string) => { center.runAction(key, actionId) },
      open: (key: NoticeKey) => center.open(key),
      openPlace: (key: NoticeKey, place: ContentPlace) => center.openPlace(key, place),
      describePlace: (place: ContentPlace) => ctx.canvas.describePlace(place),
      setDoNotDisturb: (isOn: boolean) => { center.setDoNotDisturb(isOn) },
      hooks: {
        notices: center.notices, unread: center.unread, doNotDisturb: center.doNotDisturb, centerPanel: panel.store,
        canvasList: ctx.canvases.list, canvasShown: ctx.canvases.current,
      },
    }),
  }, NoticeCenter))
  // From the 「⋯」 when the bell is folded into it: the center places itself against that.
  const releaseDescription = ctx.barButtons.describe({
    id: BAR_BUTTON_IDS.notifications, icon: BELL_ICON, press: (anchor) => { panel.toggle(anchor) },
  })
  return () => {
    releaseDescription()
    releaseCenter()
    releaseBell()
    releaseLocale()
  }
}
