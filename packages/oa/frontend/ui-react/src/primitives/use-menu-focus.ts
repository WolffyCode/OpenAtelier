/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/Menu.tsx. */
import { useCallback, useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import { focusWithoutRing } from './focus.ts'

const rowSelector = '[role="menuitem"], [role="menuitemradio"]'
const walkingKeys = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End'])

export interface MenuFocusOptions {
  readonly isOpen: boolean
  /** Around the button that opens the menu. */
  readonly root: RefObject<HTMLElement | null>
  readonly list: RefObject<HTMLElement | null>
  readonly isFirstRowFocused: boolean
  readonly onClose: () => void
}

/** Moves the focus through an open menu with the keyboard, and back to where it was when the menu closes. */
export function useMenuFocus({ isOpen, root, list, isFirstRowFocused, onClose }: MenuFocusOptions) {
  const previous = useRef<HTMLElement | null>(null)

  const rows = () => [...list.current?.querySelectorAll<HTMLElement>(rowSelector) ?? []]

  const giveBack = useCallback((isByKeyboard: boolean) => {
    const target = previous.current?.isConnected ? previous.current : root.current?.querySelector<HTMLElement>('button:not(:disabled)')
    if (!target) return
    if (isByKeyboard) target.focus()
    else focusWithoutRing(target)
  }, [root])

  /** What a row does may keep the menu open or move the focus itself. Both are known only after React has drawn. */
  const giveBackIfClosed = useCallback((isByKeyboard: boolean) => {
    queueMicrotask(() => {
      const isFocusLost = document.activeElement === null || document.activeElement === document.body
      if (list.current === null && isFocusLost) giveBack(isByKeyboard)
    })
  }, [list, giveBack])

  useEffect(() => {
    if (!isOpen) return
    const active = document.activeElement
    previous.current = active instanceof HTMLElement && active !== document.body ? active : null
    const first = rows()[0]
    if (isFirstRowFocused && first) focusWithoutRing(first)
  }, [isOpen])

  function walk(key: string) {
    const all = rows()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const last = all.length - 1
    const below = at === last ? 0 : at + 1
    const above = at <= 0 ? last : at - 1
    const next = { ArrowDown: below, ArrowUp: above, Home: 0, End: last }[key]
    if (next !== undefined) all[next]?.focus()
  }

  function leaveWithTab() {
    onClose()
    giveBack(true)
  }

  /** Tab takes the row it is on, as Enter does. Elsewhere in the menu it goes to the first row. */
  function tab() {
    const row = rows().find(candidate => candidate === document.activeElement)
    if (!row) return rows()[0]?.focus()
    if (row.getAttribute('aria-disabled') === 'true') return leaveWithTab()
    row.click()
    giveBackIfClosed(true)
  }

  function onKeyDown(event: KeyboardEvent) {
    const isPlain = !event.ctrlKey && !event.altKey && !event.metaKey
    if (!isOpen || !isPlain || event.defaultPrevented || event.nativeEvent.isComposing) return
    const isWalking = walkingKeys.has(event.key)
    if (!isWalking && event.key !== 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    if (isWalking) walk(event.key)
    else if (event.shiftKey) leaveWithTab()
    else tab()
  }

  return { onKeyDown, giveBack, giveBackIfClosed }
}
