/**
 * Whether the notice center shows, and off which bell (S11 2.7): the bell toggles it, the center draws it. Only this
 * window's drawing state; what the notices are and what is read lives in `ctx.noticeCenter`.
 * @module
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

/** Closed, or open off the bell that opened it. */
export type CenterPanelState = { readonly isOpen: false } | { readonly isOpen: true; readonly anchor: HTMLElement }

/**
 * @returns the state, and opening it off a bell or closing it.
 */
export function centerPanelStore() {
  const store = createSnapshotStore<CenterPanelState>({ isOpen: false })
  const toggle = (anchor: HTMLElement) => {
    store.set(store.getSnapshot().isOpen ? { isOpen: false } : { isOpen: true, anchor })
  }
  const close = () => { store.set({ isOpen: false }) }
  return { store, toggle, close }
}

export type CenterPanel = ReturnType<typeof centerPanelStore>
