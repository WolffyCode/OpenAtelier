/**
 * Whether the notice center shows, and off which bell (S11 2.7): the bell toggles it, the center draws it. Only this
 * window's drawing state; what the notices are and what is read lives in `ctx.noticeCenter`.
 * @module
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { NoticeKey, NoticeOpening } from '../../contract.ts'

/** A notice opened from the line rolling out of the bell that asks which of several cards (S11 2.10). */
export interface CenterAsking {
  readonly key: NoticeKey
  readonly opening: Extract<NoticeOpening, { readonly kind: 'choose' }>
}

/**
 * Closed, or open off the bell that opened it; opened for a notice that asks which card, the center pops「去哪一张」
 * beside that notice's row at once.
 */
export type CenterPanelState =
  | { readonly isOpen: false }
  | { readonly isOpen: true; readonly anchor: HTMLElement; readonly asking?: CenterAsking }

/**
 * @returns the state, and opening it off a bell, opening it to ask which card, or closing it.
 */
export function centerPanelStore() {
  const store = createSnapshotStore<CenterPanelState>({ isOpen: false })
  const toggle = (anchor: HTMLElement) => {
    store.set(store.getSnapshot().isOpen ? { isOpen: false } : { isOpen: true, anchor })
  }
  const close = () => { store.set({ isOpen: false }) }
  /** Open off a bell, asking which card for a notice. */
  const ask = (anchor: HTMLElement, asking: CenterAsking) => { store.set({ isOpen: true, anchor, asking }) }
  return { store, toggle, close, ask }
}

export type CenterPanel = ReturnType<typeof centerPanelStore>
