/**
 * The Sessions panel (spec 3-11): opened from the island's Sessions item, it floats on the canvas under the
 * island without dimming the window, and closes on Esc, on a pointer outside it or once a row opens.
 * @module
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react'
import { Tooltip, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { ISLAND_ATTRIBUTE } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { groupFolds, RecentSessions, type GroupFolds, type recentSessions } from './recent.tsx'
import css from './SessionsPanel.module.css'

/** Closed, or open under the island item that opened it. */
export type SessionsPanelState = { readonly open: false } | { readonly open: true; readonly anchor: HTMLElement }

/** Wait before a head button's tooltip shows. */
const TOOLTIP_DELAY_MS = 500
/** Where the panel sits relative to its opener (演示页 07-浮层.js openSessionPanel). */
const PANEL_GAP = 8
const PANEL_ANCHOR_INSET = 40
const PANEL_MARGIN = 12

/**
 * The panel's open state, shared by the island item that toggles it and the overlay that draws it, and the
 * workspace groups folded in it, which outlive one opening.
 * @returns the store, its two transitions and the folds.
 */
export function sessionsPanelStore() {
  const store = createSnapshotStore<SessionsPanelState>({ open: false })
  const folds = groupFolds()
  const toggle = (anchor: HTMLElement) => {
    const current = store.getSnapshot()
    store.set(current.open ? { open: false } : { open: true, anchor })
  }
  const close = () => { store.set({ open: false }) }
  return { store, toggle, close, folds }
}

/** What the panel injects: the catalog, the panel state and its actions. */
export type SessionsPanelInjected = {
  readonly recent: ReturnType<typeof recentSessions>
  readonly close: () => void
  readonly startSession: () => void
  readonly folds: GroupFolds
  readonly hooks: { readonly sessionsPanel: HostObservable<SessionsPanelState> }
}

/** Below the island, starting a little left of the opener, kept inside the window. */
function placeUnder(anchor: HTMLElement, panel: HTMLElement): CSSProperties {
  const frame = panel.offsetParent?.getBoundingClientRect() ?? new DOMRect()
  const island = (anchor.closest(`[${ISLAND_ATTRIBUTE}]`) ?? anchor).getBoundingClientRect()
  const opener = anchor.getBoundingClientRect()
  const widest = frame.width - panel.offsetWidth - PANEL_MARGIN
  const left = Math.max(PANEL_MARGIN, Math.min(opener.left - frame.left - PANEL_ANCHOR_INSET, widest))
  return { left, top: island.bottom - frame.top + PANEL_GAP }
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
  const opener = useMemo(() => ({ current: anchor }), [anchor])
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const rows = useSyncExternalStore(recent.rows.subscribe, recent.rows.getSnapshot)
  const shown = rows.filter(row => !row.archived).length
  useDismissOnOutsidePointer(panel, state.open, close, opener)
  // Placed before the first paint, so the panel never shows at the stylesheet's fallback spot.
  useLayoutEffect(() => {
    if (anchor && panel.current) setPlace(placeUnder(anchor, panel.current))
  }, [anchor])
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
  return <section ref={panel} className={css.panel} style={place} aria-label={t('sessions')} onKeyDown={keyDown}>
    <header className={css.head}>
      <span className={css.title}>{t('sessions')}</span>
      <span className={css.count}>{shown}</span>
      <span className={css.grow} />
      {/* Pinning becomes the session list card (spec 3-12, 5-10), which does not exist yet: shown, not clickable. */}
      <Tooltip label={t('later')} side="bottom" delayMs={TOOLTIP_DELAY_MS}>
        <button type="button" className={css.headButton} aria-label={t('pin')} aria-disabled='true'><Icon name='general/pin' /></button>
      </Tooltip>
      <button type="button" className={css.headButton} aria-label={t('newSession')} title={t('newSession')} onClick={start}><Icon name='session-new' /></button>
    </header>
    <RecentSessions recent={recent} close={close} folds={folds} t={t} />
  </section>
}
