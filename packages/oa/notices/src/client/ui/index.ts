/**
 * The notices' drawing (E3, S11 2.7, 2.8): the bell on the bars with the line rolling out of it, and the notice center
 * opened off the bell. Everything shown comes from `ctx.noticeCenter`; this only draws it and sends what the user does.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import type { ContentPlace, PlaceDescription } from '@openatelier/canvas/client/contract'
import type { NoticeKey, NoticeRoll } from '../../contract.ts'
import type { NoticeModel } from '../model.ts'
import type { OutsideNotifier } from '../outside.ts'
import type { NoticePreferences, PreferenceChange } from '../preferences.ts'
import { Bell, BELL_ICON } from './Bell.tsx'
import { centerPanelStore } from './center-panel.ts'
import { dictionaries } from './locales.ts'
import { NoticeCenter } from './NoticeCenter.tsx'
import { NoticesPage } from './NoticesPage.tsx'
import { dictionaries as pageDictionaries, NOTICE_SETTINGS_LOCALE } from './page-locales.ts'

/** The notice center's copy namespace. */
export const NOTICE_CENTER_LOCALE = 'oaNoticeCenter'
const BELL_SELECTOR = '[data-oa-notice-bell]'

/** What is drawn and what the user sets. */
export interface NoticeUiSources {
  /** The notices as they are drawn: the plugin's own `ctx.noticeCenter`. */
  readonly center: NoticeModel
  readonly preferences: NoticePreferences
  readonly outside: OutsideNotifier
}

/**
 * Register the bell and the notice center; the notices plugin calls this once its center is provided.
 * @param ctx - the plugin context, with the slots, the bar buttons and the locale injected.
 * @param sources - the notices, what is set about them and what shows them outside the window.
 * @returns take them all away again.
 */
export function registerNoticeUi(ctx: Context, sources: NoticeUiSources): () => void {
  const { center, outside } = sources
  const releaseLocale = ctx.locale.register(NOTICE_CENTER_LOCALE, dictionaries)
  const panel = centerPanelStore()
  // Opening the center takes the line away, however it was opened (S11 2.1「打开通知中心才收」: the bell, its 「⋯」 entry,
  // a line asking which card); one rolling out while the center shows goes at once, the center showing it already.
  const collectRollIntoCenter = () => {
    if (panel.store.getSnapshot().isOpen && center.rolling.getSnapshot() !== undefined) center.dismissRoll()
  }
  const releasePanelFollow = panel.store.subscribe(collectRollIntoCenter)
  const releaseRollingFollow = center.rolling.subscribe(collectRollIntoCenter)
  // One notice goes where it points, opening the center when its Session is open in several cards; several open it.
  const openNotice = (key: NoticeKey, bell: HTMLElement | null) => {
    center.open(key).then(async (opening) => {
      if (opening.kind !== 'choose') return
      // Several cards: the center opens with「去哪一张」beside the notice's row (S11 2.10); one card was gone to. With the
      // bell off the bars there is nowhere to ask from: the card used last, else the first.
      const place = opening.preferred ?? opening.places[0]
      if (bell !== null) panel.ask(bell, { key, opening })
      else if (place !== undefined) await center.openPlace(key, place)
    }).catch((error: unknown) => { console.error('notices: opening a notice failed', error) })
  }
  const openRoll = (roll: NoticeRoll, bell: HTMLElement) => {
    const [only] = roll.notices
    center.dismissRoll()
    if (only === undefined || roll.notices.length > 1) panel.toggle(bell)
    else openNotice(only.key, bell)
  }
  const settingsPage = registerSettingsPage(ctx, sources, panel.close)
  const releaseOpened = outside.onOpened((key) => {
    // The cards are under the settings when those are open.
    ctx.get('settingsPanel')?.close()
    openNotice(key, document.querySelector<HTMLElement>(BELL_SELECTOR))
  })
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
      placeWords: (place: PlaceDescription) => ctx.canvas.placeWords(place),
      whereChooserWords: (name: string, count: number) => ctx.canvas.whereChooserWords(name, count),
      setDoNotDisturb: (isOn: boolean) => { center.setDoNotDisturb(isOn) },
      hooks: {
        notices: center.notices, unread: center.unread, doNotDisturb: center.doNotDisturb, centerPanel: panel.store,
        canvasList: ctx.canvases.list, canvasShown: ctx.canvases.current, settingsPage,
      },
    }),
  }, NoticeCenter))
  // From the 「⋯」 when the bell is folded into it: the center places itself against that.
  const releaseDescription = ctx.barButtons.describe({
    id: BAR_BUTTON_IDS.notifications, group: 'system', icon: BELL_ICON, press: (anchor) => { panel.toggle(anchor) },
  })
  return () => {
    releaseOpened()
    releaseRollingFollow()
    releasePanelFollow()
    releaseDescription()
    releaseCenter()
    releaseBell()
    releaseLocale()
  }
}

/**
 * Fill the notifications page of the settings, for as long as this window may read them.
 * @param ctx - the plugin context.
 * @param sources - what the page draws and changes.
 * @param closeCenter - put the notice center away, which the settings would cover.
 * @returns opening the page; undefined while there are no settings.
 */
function registerSettingsPage(
  ctx: Context, { center, preferences, outside }: NoticeUiSources, closeCenter: () => void,
): HostObservable<(() => void) | undefined> {
  const openPage = new ValueSource<(() => void) | undefined>(undefined)
  const forgetFailure = (): void => { preferences.forgetFailure() }
  ctx.inject(['settingsPanel'], (scope) => {
    scope.effect(() => scope.locale.register(NOTICE_SETTINGS_LOCALE, pageDictionaries), 'notices: settings copy')
    scope.slots.inject(SETTINGS_PAGE_SLOT, () => scope.slots.register({
      name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.notices, locale: NOTICE_SETTINGS_LOCALE,
      inject: () => ({
        place: outside.place,
        change: (change: PreferenceChange) => { void preferences.change(change) },
        retry: () => { preferences.retry() },
        forgetFailure,
        setDoNotDisturb: (isOn: boolean) => { center.setDoNotDisturb(isOn) },
        ask: () => { outside.ask() },
        openSystemSettings: outside.openSettings,
        hooks: {
          kinds: center.registeredKinds, preferences: preferences.view, doNotDisturb: center.doNotDisturb,
          access: outside.access, link: scope.hostStatus.local.status,
        },
      }),
    }, NoticesPage))
    scope.effect(() => {
      openPage.set(() => {
        closeCenter()
        scope.settingsPanel.open(SETTINGS_PAGES.notices)
      })
      return () => { openPage.set(undefined) }
    }, 'notices: way to the settings')
  })
  return openPage
}
