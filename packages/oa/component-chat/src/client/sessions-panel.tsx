/**
 * The Sessions panel (spec 3-11, S11 三): opened from the Sessions button, it hangs off the button's bar without
 * dimming the window, and closes on Esc, on its close button, on a pointer outside it or once a row opens.
 * @module
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react'
import { Tooltip, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { BAR_ATTRIBUTE, type BarEdge } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { groupFolds, RecentSessions, type GroupFolds, type recentSessions } from './recent.tsx'
import css from './SessionsPanel.module.css'

/** Closed, or open off the bar button that opened it. */
export type SessionsPanelState = { readonly open: false } | { readonly open: true; readonly anchor: HTMLElement }

/** From a top or bottom bar, the panel keeps this far from the window edge on its button's side (S11 1.5). */
const PANEL_EDGE_INSET = 8
/** …and runs to this far from the opposite window edge. */
const PANEL_FAR_INSET = 12
/** The space between the panel and the bar it hangs off; along a side bar also at both of its ends. */
const PANEL_BAR_GAP = 4

/** A rectangle relative to the window frame. */
export interface FrameRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/**
 * The panel's open state, shared by the bar button that toggles it and the overlay that draws it, and the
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

/**
 * Where the panel goes off its button's bar (S11 1.5): from a top or bottom bar it hangs down (or up) off the bar,
 * against the window edge on the button's side, as tall as the window allows; from a side bar it slides out beside
 * the bar and runs its length, like a tool window.
 * @param edge - the edge of the button's bar.
 * @param bar - the bar, relative to the window frame.
 * @param opener - the button, relative to the window frame.
 * @param size - the window frame's size.
 * @returns the panel's inset from each window edge it is held by.
 */
export function placeOffBar(
  edge: BarEdge, bar: FrameRect, opener: FrameRect, size: { readonly width: number; readonly height: number },
): CSSProperties {
  if (edge === 'left') return { left: bar.right + PANEL_BAR_GAP, top: bar.top + PANEL_BAR_GAP, bottom: size.height - bar.bottom + PANEL_BAR_GAP }
  if (edge === 'right') return { right: size.width - bar.left + PANEL_BAR_GAP, top: bar.top + PANEL_BAR_GAP, bottom: size.height - bar.bottom + PANEL_BAR_GAP }
  const isOnLeftHalf = (opener.left + opener.right) / 2 < size.width / 2
  const side = isOnLeftHalf ? { left: PANEL_EDGE_INSET } : { right: PANEL_EDGE_INSET }
  if (edge === 'bottom') return { ...side, top: PANEL_FAR_INSET, bottom: size.height - bar.top + PANEL_BAR_GAP }
  return { ...side, top: bar.bottom + PANEL_BAR_GAP, bottom: PANEL_FAR_INSET }
}

/**
 * @param element - an element in the window.
 * @param frame - the window frame's box.
 * @returns the element's box relative to the frame.
 */
function frameRect(element: Element, frame: DOMRect): FrameRect {
  const box = element.getBoundingClientRect()
  return { left: box.left - frame.left, top: box.top - frame.top, right: box.right - frame.left, bottom: box.bottom - frame.top }
}

/** Place the panel off the bar its opener is on; an opener on no bar counts as on the top one. */
function placeAgainstBar(anchor: HTMLElement, panel: HTMLElement): CSSProperties {
  const frame = panel.offsetParent?.getBoundingClientRect() ?? new DOMRect()
  const bar = anchor.closest(`[${BAR_ATTRIBUTE}]`)
  const edge = (bar?.getAttribute(BAR_ATTRIBUTE) ?? 'top') as BarEdge
  return placeOffBar(edge, frameRect(bar ?? anchor, frame), frameRect(anchor, frame), { width: frame.width, height: frame.height })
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
    if (anchor && panel.current) setPlace(placeAgainstBar(anchor, panel.current))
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
      <Tooltip label={t('later')} side="bottom">
        <button type="button" className={css.headButton} aria-label={t('pin')} aria-disabled='true'><Icon name='general/pin' /></button>
      </Tooltip>
      <Tooltip label={t('newSession')} side="bottom">
        <button type="button" className={css.headButton} aria-label={t('newSession')} onClick={start}><Icon name='session-new' /></button>
      </Tooltip>
      <button type="button" className={css.headButton} aria-label={t('close')} onClick={close}><Icon name='general/close' /></button>
    </header>
    <RecentSessions recent={recent} close={close} folds={folds} t={t} />
  </section>
}
