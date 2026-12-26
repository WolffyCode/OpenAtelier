/**
 * The Sessions panel (spec 3-11, S11 三): opened from the Sessions button, it hangs off the button's bar without
 * dimming the window. From the button of an empty conversation it lists what a terminal has instead, at that button.
 * It closes on Esc, on its close button, on a pointer outside it or once a row opens.
 * @module
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react'
import { Tooltip, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { BAR_PANEL_ATTRIBUTE, BAR_PANEL_HEAD_ATTRIBUTE, placeAgainstBar } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { groupFolds, RecentSessions, type GroupFolds, type recentSessions } from './recent.tsx'
import { TakeOver } from './take-over.tsx'
import css from './SessionsPanel.module.css'

/** Closed, or open off the button that opened it, which may have asked for the conversations to take over. */
export type SessionsPanelState =
  | { readonly open: false }
  | { readonly open: true; readonly anchor: HTMLElement; readonly isTakingOver?: true }

/**
 * The panel's open state, shared by the bar button that toggles it and the overlay that draws it, and the
 * workspace groups folded in it, which outlive one opening.
 * @returns the store, its transitions and the folds.
 */
export function sessionsPanelStore() {
  const store = createSnapshotStore<SessionsPanelState>({ open: false })
  const folds = groupFolds()
  const toggle = (anchor: HTMLElement) => {
    const current = store.getSnapshot()
    store.set(current.open ? { open: false } : { open: true, anchor })
  }
  const takeOver = (anchor: HTMLElement) => { store.set({ open: true, anchor, isTakingOver: true }) }
  const close = () => { store.set({ open: false }) }
  return { store, toggle, takeOver, close, folds }
}

/** Between the panel and the button it opens from, and the edges of the window. */
const BUTTON_GAP = 4
const WINDOW_GAP = 8
/** Enough for the search field and a few conversations. */
const LEAST_HEIGHT = 280

/** Hang the panel off a button that is on no bar, its end at the button's: below, or above where there is more room. */
function placeAtButton(anchor: HTMLElement, panel: HTMLElement): CSSProperties {
  const frame = panel.offsetParent?.getBoundingClientRect() ?? new DOMRect()
  const button = anchor.getBoundingClientRect()
  const below = frame.bottom - button.bottom - BUTTON_GAP - WINDOW_GAP
  const above = button.top - frame.top - BUTTON_GAP - WINDOW_GAP
  const furthest = frame.width - panel.offsetWidth - WINDOW_GAP
  const left = Math.max(WINDOW_GAP, Math.min(furthest, button.right - frame.left - panel.offsetWidth))
  const isBelow = below >= LEAST_HEIGHT || below >= above
  if (isBelow) return { left, top: button.bottom - frame.top + BUTTON_GAP, maxHeight: below }
  return { left, bottom: frame.bottom - button.top + BUTTON_GAP, maxHeight: above }
}

/** What the panel injects: the catalog, the panel state and its actions. */
export type SessionsPanelInjected = {
  readonly recent: ReturnType<typeof recentSessions>
  readonly close: () => void
  readonly startSession: () => void
  readonly folds: GroupFolds
  readonly hooks: { readonly sessionsPanel: HostObservable<SessionsPanelState> }
}

/**
 * The panel; nothing while closed.
 * @param props - catalog, panel state hook, actions and copy.
 * @returns the panel.
 */
export function SessionsPanel({ t, recent, close, startSession, folds, useSessionsPanel }: PropsLocale<'oaChat'> & InjectFace<SessionsPanelInjected>) {
  const state = useSessionsPanel(value => value)
  const panel = useRef<HTMLElement>(null)
  const [place, setPlace] = useState<CSSProperties>()
  const anchor = state.open ? state.anchor : null
  const isTakingOver = state.open && state.isTakingOver === true
  const opener = useMemo(() => ({ current: anchor }), [anchor])
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const rows = useSyncExternalStore(recent.rows.subscribe, recent.rows.getSnapshot)
  const shown = rows.filter(row => !row.archived).length
  useDismissOnOutsidePointer(panel, state.open, close, opener)
  // Placed before the first paint, so the panel never shows at the stylesheet's fallback spot.
  useLayoutEffect(() => {
    if (anchor && panel.current) setPlace((isTakingOver ? placeAtButton : placeAgainstBar)(anchor, panel.current))
  }, [anchor, isTakingOver])
  if (!state.open) return null
  const keyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    close()
    state.anchor.focus()
  }
  const start = () => {
    close()
    startSession()
  }
  if (isTakingOver) {
    return <section ref={panel} {...{ [BAR_PANEL_ATTRIBUTE]: '' }} style={place} aria-label={t('takeOver.title')} onKeyDown={keyDown}>
      <header {...{ [BAR_PANEL_HEAD_ATTRIBUTE]: '' }}>
        <span className={css.title}>{t('takeOver.title')}</span>
        <span className={css.grow} />
        <button type="button" aria-label={t('close')} onClick={close}><Icon name='general/close' /></button>
      </header>
      <TakeOver recent={recent} close={close} t={t} />
    </section>
  }
  return <section ref={panel} {...{ [BAR_PANEL_ATTRIBUTE]: '' }} style={place} aria-label={t('sessions')} onKeyDown={keyDown}>
    <header {...{ [BAR_PANEL_HEAD_ATTRIBUTE]: '' }}>
      <span className={css.title}>{t('sessions')}</span>
      <span className={css.count}>{shown}</span>
      <span className={css.grow} />
      {/* Pinning becomes the session list card (spec 3-12, 5-10), which does not exist yet: shown, not clickable. */}
      <Tooltip label={t('later')} side="bottom">
        <button type="button" aria-label={t('pin')} aria-disabled='true'><Icon name='general/pin' /></button>
      </Tooltip>
      <Tooltip label={t('newSession')} side="bottom">
        <button type="button" aria-label={t('newSession')} onClick={start}><Icon name='session-new' /></button>
      </Tooltip>
      <button type="button" aria-label={t('close')} onClick={close}><Icon name='general/close' /></button>
    </header>
    <RecentSessions recent={recent} close={close} folds={folds} t={t} />
  </section>
}
