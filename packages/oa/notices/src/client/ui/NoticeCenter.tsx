/**
 * The notice center (S11 2.7): opened off the bell, it hangs off the bell's bar in the material of a card, lists the
 * notices under a filter and in groups, and lets the user read, clear and answer them there. The keyboard works on the
 * selected row (S11 2.7「选中哪一行」). It closes on Esc, on its close button, on a pointer outside it and once a notice
 * took the user to its card.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Switch, Tooltip, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasSummary } from '@openatelier/canvas/client/canvases-contract'
import type { ContentPlace, PlaceDescription, PlaceWords, WhereChooserWords } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import { BAR_PANEL_ATTRIBUTE, BAR_PANEL_HEAD_ATTRIBUTE, placeAgainstBar } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import type { ClearedNotices, NoticeKey, NoticeOpening, NoticeView, UnreadCount } from '../../contract.ts'
import { BELL_ICON } from './Bell.tsx'
import { centerGroups, filterCounts, type CenterFilter, type CenterGroupName } from './center-groups.ts'
import type { CenterAsking, CenterPanelState } from './center-panel.ts'
import { keyedAction, openingSelection, steppedSelection } from './center-selection.ts'
import { NoticeRow, type RowActions } from './NoticeRow.tsx'
import css from './NoticeCenter.module.css'
import { whereChoices } from './where-chooser.ts'
import { WhereChooser, type WhereAsking } from './WhereChooser.tsx'
import type {} from './locales.ts'

type Copy = PropsLocale<'oaNoticeCenter'>

/** The bar 「已清掉 n 条读过的　撤销」 stays this long (S11 2.7). */
const UNDO_SHOWN_MS = 5000
/** The times on the rows move on this often. */
const CLOCK_TICK_MS = 30_000
/** The head's and the footer's icons (.nph .hb). */
const HEAD_ICON_SIZE = 16
/** The empty center's faint bell (.nempty .ic). */
const EMPTY_ICON_SIZE = 28

const FILTERS: readonly CenterFilter[] = ['all', 'action', 'unread']
const FILTER_KEYS = { all: 'filter.all', action: 'filter.action', unread: 'filter.unread' } as const
const GROUP_KEYS = { action: 'group.action', today: 'group.today', earlier: 'group.earlier', app: 'group.app' } as const satisfies Record<CenterGroupName, string>
/** ↓ and ↑ step the selected row. */
const SELECTION_STEPS: Partial<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowUp: -1 }
/** Controls in the center that take ↩ themselves: a press there is theirs, not the selected row's. */
const OWN_ENTER_CONTROLS = 'button, [role="switch"], input'

/** What the center injects: the notices, the count, do not disturb, its own state and what the user does. */
export type NoticeCenterInjected = {
  readonly close: () => void
  readonly markRead: (key: NoticeKey) => void
  readonly markAllRead: () => void
  readonly clear: (key: NoticeKey) => void
  readonly clearRead: () => ClearedNotices
  readonly runAction: (key: NoticeKey, actionId: string) => void
  /** Go where a notice points; it may ask which of several cards. */
  readonly open: (key: NoticeKey) => Promise<NoticeOpening>
  /** Go to the card picked for a notice in the chooser. */
  readonly openPlace: (key: NoticeKey, place: ContentPlace) => Promise<void>
  /** How the canvas describes a place, and says it (the chooser's rows). */
  readonly describePlace: (place: ContentPlace) => PlaceDescription | undefined
  readonly placeWords: (place: PlaceDescription) => PlaceWords
  /** The words around the 「去哪一张」 chooser, the canvas's. */
  readonly whereChooserWords: (name: string, count: number) => WhereChooserWords
  readonly setDoNotDisturb: (isOn: boolean) => void
  readonly hooks: {
    /** Opens the notifications page of the settings; undefined while this window may not read the settings. */
    readonly settingsPage: HostObservable<(() => void) | undefined>
    readonly notices: HostObservable<readonly NoticeView[]>
    readonly unread: HostObservable<UnreadCount>
    readonly doNotDisturb: HostObservable<boolean>
    readonly centerPanel: HostObservable<CenterPanelState>
    readonly canvasList: HostObservable<readonly CanvasSummary[]>
    readonly canvasShown: HostObservable<CanvasId>
  }
}

/**
 * The time the rows are named against, moving on while the center is open.
 * @param isOpen - whether the center shows; closed, nothing ticks.
 * @returns epoch ms, at most half a minute old.
 */
function useClock(isOpen: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isOpen) return undefined
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, CLOCK_TICK_MS)
    return () => { clearInterval(timer) }
  }, [isOpen])
  return now
}

/**
 * The cleared notices the bar above the footer offers to take back, for 5 seconds.
 * @returns what was cleared last, and showing or hiding it.
 */
function useUndoBar() {
  const [cleared, setCleared] = useState<ClearedNotices>()
  useEffect(() => {
    if (cleared === undefined) return undefined
    const timer = setTimeout(() => { setCleared(undefined) }, UNDO_SHOWN_MS)
    return () => { clearTimeout(timer) }
  }, [cleared])
  return { cleared, show: setCleared, hide: () => { setCleared(undefined) } }
}

/**
 * The center; nothing while closed.
 * @param props - the notices, the center's state, what it does and the copy.
 * @returns the center.
 */
export function NoticeCenter({
  t, close, markRead, markAllRead, clear, clearRead, runAction, open, openPlace, describePlace, placeWords, whereChooserWords,
  setDoNotDisturb,
  useNotices, useUnread, useDoNotDisturb, useCenterPanel, useCanvasList, useCanvasShown, useSettingsPage,
}: Copy & InjectFace<NoticeCenterInjected>) {
  const state = useCenterPanel(value => value)
  const notices = useNotices(value => value)
  const unread = useUnread(value => value)
  const isDoNotDisturb = useDoNotDisturb(value => value)
  const canvases = useCanvasList(value => value)
  const shown = useCanvasShown(value => value)
  const openSettingsPage = useSettingsPage(value => value)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [asking, setAsking] = useState<WhereAsking & { readonly key: NoticeKey }>()
  const [place, setPlace] = useState<CSSProperties>()
  const [filter, setFilter] = useState<CenterFilter>('all')
  const [selected, setSelected] = useState<NoticeKey>()
  const undo = useUndoBar()
  const now = useClock(state.isOpen)
  const anchor = state.isOpen ? state.anchor : null
  const groups = useMemo(() => centerGroups(notices, filter, now), [notices, filter, now])
  // Opened, the first row needing the user is selected; none without one (S11 2.7「选中哪一行」).
  const openedOff = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (anchor === openedOff.current) return
    openedOff.current = anchor
    setSelected(anchor === null ? undefined : openingSelection(groups))
  }, [anchor, groups])
  const opener = useMemo(() => ({ current: anchor }), [anchor])
  // The chooser beside the center is part of it: a press there is not outside.
  useDismissOnOutsidePointer(root, state.isOpen, close, opener)
  useEffect(() => { if (!state.isOpen) setAsking(undefined) }, [state.isOpen])
  useEffect(() => {
    if (anchor === null) return undefined
    // Esc closes the center wherever the keyboard is (S11 2.7): a row answered moves away with the focus it had. The
    // chooser over it takes its own Esc first.
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close()
      anchor.focus()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => { window.removeEventListener('keydown', closeOnEscape) }
  }, [anchor, close])
  // 「去哪一张」beside a notice's row, the card used last picked first (S11 2.10).
  const askWhere = useCallback((key: NoticeKey, opening: CenterAsking['opening'], row: HTMLElement) => {
    const title = notices.find(notice => notice.key === key)?.title ?? ''
    const notes = whereChooserWords(title, opening.places.length)
    const choices = whereChoices({ places: opening.places, describe: describePlace, words: placeWords, notes, canvases, shown })
    const preferred = opening.preferred
    const preferredAt = preferred === undefined ? -1 : choices.places.findIndex(place => place.componentId === preferred.componentId)
    // The line beside the head counts the cards listed, which leaves out one closed meanwhile.
    const words = whereChooserWords(title, choices.places.length)
    setAsking({ key, title, words, ...choices, preferred: Math.max(0, preferredAt), row })
  }, [describePlace, placeWords, whereChooserWords, canvases, shown, notices])
  // A notice that took the user to its card closes the center; one open in several cards asks which first.
  const openNotice = useCallback((key: NoticeKey, row: HTMLElement) => {
    open(key).then((opening) => {
      if (opening.kind === 'went') close()
      else askWhere(key, opening, row)
    }).catch((error: unknown) => { console.error('notices: opening a notice failed', error) })
  }, [open, close, askWhere])
  const pending = state.isOpen ? state.asking : undefined
  // The question the line asked last, asked once: Esc keeps the center without asking again.
  const asked = useRef<CenterAsking | undefined>(undefined)
  // Opened from the line rolling out of the bell for a notice of several cards: ask beside its row once it is drawn.
  useLayoutEffect(() => {
    if (pending === undefined || asked.current === pending) return
    const rows = [...panel.current?.querySelectorAll<HTMLElement>('[data-oa-notice-row]') ?? []]
    const row = rows.find(candidate => candidate.dataset.oaNoticeRow === pending.key)
    if (row === undefined) return
    asked.current = pending
    askWhere(pending.key, pending.opening, row)
  }, [pending, askWhere])
  // ↑↓ step the selection, ↩ opens it, ⌘↩ and the number keys answer it; the chooser over the center takes its keys first.
  useEffect(() => {
    if (anchor === null || asking !== undefined) return undefined
    const rowOf = (key: NoticeKey) => [...panel.current?.querySelectorAll<HTMLElement>('[data-oa-notice-row]') ?? []]
      .find(row => row.dataset.oaNoticeRow === key)
    const workOnSelected = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return
      const step = SELECTION_STEPS[event.key]
      const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
      if (step !== undefined && isPlain) {
        event.preventDefault()
        const rows = groups.flatMap(group => group.notices.map(notice => notice.key))
        const next = steppedSelection(rows, selected, step)
        setSelected(next)
        if (next !== undefined) rowOf(next)?.scrollIntoView({ block: 'nearest' })
        return
      }
      const notice = groups.flatMap(group => group.notices).find(candidate => candidate.key === selected)
      if (notice === undefined) return
      const pressed = keyedAction(notice, event)
      if (pressed !== undefined) {
        event.preventDefault()
        runAction(notice.key, pressed.id)
        return
      }
      const isOnOwnControl = event.target instanceof Element && event.target.closest(OWN_ENTER_CONTROLS) !== null
      const row = rowOf(notice.key)
      if (event.key !== 'Enter' || !isPlain || isOnOwnControl || row === undefined) return
      event.preventDefault()
      openNotice(notice.key, row)
    }
    window.addEventListener('keydown', workOnSelected)
    return () => { window.removeEventListener('keydown', workOnSelected) }
  }, [anchor, asking, groups, selected, runAction, openNotice])
  const pickPlace = useCallback((chosen: ContentPlace) => {
    if (asking === undefined) return
    openPlace(asking.key, chosen).then(close).catch((error: unknown) => { console.error('notices: going to a card failed', error) })
  }, [asking, openPlace, close])
  const stopAsking = useCallback(() => {
    asking?.row.focus()
    setAsking(undefined)
  }, [asking])
  // Placed before the first paint, so the center never shows at the stylesheet's fallback spot.
  useLayoutEffect(() => {
    if (anchor && panel.current) setPlace(placeAgainstBar(anchor, panel.current))
  }, [anchor])
  if (!state.isOpen) return null
  const counts = filterCounts(notices)
  const rowActions: RowActions = { onOpen: openNotice, onMarkRead: markRead, onClear: clear, onAction: runAction, onSelect: setSelected }
  return <div ref={root} className={css.centerRoot}><section
    ref={panel}
    {...{ [BAR_PANEL_ATTRIBUTE]: '' }}
    className={css.center}
    style={place}
    aria-label={t('center')}
    data-oa-notice-center=''
  >
    <header {...{ [BAR_PANEL_HEAD_ATTRIBUTE]: '' }}>
      <span className={css.title}>{t('center')}</span>
      {unread.count > 0 && <span className={css.unread}>{t('center.unread', { count: unread.count })}</span>}
      <span className={css.grow} />
      <Tooltip label={t('center.markAllRead')} side='bottom'>
        <button type='button' aria-label={t('center.markAllRead')} onClick={markAllRead}><Icon name='actions/checked' size={HEAD_ICON_SIZE} /></button>
      </Tooltip>
      {openSettingsPage !== undefined && <Tooltip label={t('center.byKind')} side='bottom'>
        <button type='button' aria-label={t('center.byKind')} onClick={openSettingsPage}><Icon name='general/settings' size={HEAD_ICON_SIZE} /></button>
      </Tooltip>}
      <button type='button' aria-label={t('center.close')} onClick={close}><Icon name='general/close' size={HEAD_ICON_SIZE} /></button>
    </header>
    <div className={css.filters}>
      {FILTERS.map(name => <button
        key={name}
        type='button'
        className={css.chip}
        aria-pressed={filter === name}
        data-filter={name}
        onClick={() => { setFilter(name) }}
      >
        {t(FILTER_KEYS[name])}
        <span className={css.chipCount}>{counts[name]}</span>
      </button>)}
      <span className={css.dnd}>
        {t('dnd')}
        <Switch checked={isDoNotDisturb} onChange={setDoNotDisturb} label={t('dnd')} className={css.dndSwitch} />
      </span>
    </div>
    {isDoNotDisturb && <div className={css.dndBar} role='note'>
      <Icon name='general/hide' size={HEAD_ICON_SIZE} />
      <span className={css.dndText}><b>{t('dnd.on')}</b><span>{t('dnd.detail')}</span></span>
      <button type='button' className={css.link} onClick={() => { setDoNotDisturb(false) }}>{t('dnd.off')}</button>
    </div>}
    <div ref={followScrolling} className={`${css.list} ${QUIET_SCROLL_CLASS}`} role='list'>
      {groups.length === 0 && <div className={css.empty}>
        <Icon name={BELL_ICON} size={EMPTY_ICON_SIZE} />
        <b>{t('empty')}</b>
        <span>{t('empty.detail')}</span>
      </div>}
      {groups.map(group => <div key={group.name} role='group' aria-label={t(GROUP_KEYS[group.name])}>
        <div className={css.groupHead} data-group={group.name}>
          {t(GROUP_KEYS[group.name])}
          {group.name === 'action' && <span className={css.groupNote}>{t('group.action.note')}</span>}
        </div>
        {group.notices.map(notice => <NoticeRow
          key={notice.key}
          notice={notice}
          now={now}
          isSelected={notice.key === selected}
          t={t}
          {...rowActions}
        />)}
      </div>)}
    </div>
    {undo.cleared !== undefined && <div className={css.undo} role='status'>
      <Icon name='general/delete' size={HEAD_ICON_SIZE} />
      {t('cleared', { count: undo.cleared.count })}
      <button type='button' className={css.link} onClick={() => {
        undo.cleared?.undo()
        undo.hide()
      }}>{t('cleared.undo')}</button>
    </div>}
    <footer className={css.footer}>
      <button type='button' onClick={markAllRead}>{t('center.markAllRead')}</button>
      <button type='button' onClick={() => {
        const cleared = clearRead()
        if (cleared.count > 0) undo.show(cleared)
      }}>{t('center.clearRead')}</button>
      {openSettingsPage !== undefined && <button type='button' className={css.footerEnd} onClick={openSettingsPage}>
        {t('center.byKind.more')}
      </button>}
    </footer>
  </section>
  {asking !== undefined && <WhereChooser asking={asking} panel={panel.current} pick={pickPlace} dismiss={stopAsking} />}
  </div>
}
