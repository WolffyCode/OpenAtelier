/** Where the keyboard goes while a request waits above the composer, which it may take the place of. */
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { REQUEST_HANDOVER_MS } from './use-request-handover.ts'

const REQUEST = '[data-composer-request]'
const CONVERSATION = '[data-conversation-content]'
/** A request asks for a confirmation in a dialog of its own, drawn outside the conversation. */
const DIALOG = '[role="dialog"], [role="alertdialog"]'

/** Whether no element holds the keyboard, so taking it takes it from nobody. */
function isKeyboardFree(): boolean {
  return document.activeElement === null || document.activeElement === document.body
}

/**
 * Give the keyboard back to the composer once no request waits any more, if it had it before or while one did and the
 * user has not gone elsewhere since.
 * @param awaitsUser - whether a request waits.
 * @param root - the element of the draft, or null while there is none.
 * @param giveBack - puts the caret where it was.
 * @returns whether the keyboard has only just come back and nothing was written since: the second of two quick presses is
 *   meant for the request, not for the draft.
 */
export function useFocusReturn(awaitsUser: boolean, root: HTMLElement | null, giveBack: () => void): () => boolean {
  const isOwed = useRef(false)
  const backAt = useRef(-Infinity)
  const onOver = useEffectEvent(giveBack)
  useLayoutEffect(() => {
    if (!awaitsUser) {
      const restore = isOwed.current && isKeyboardFree()
      isOwed.current = false
      if (!restore || root === null) return undefined
      onOver()
      backAt.current = performance.now()
      const clear = () => { backAt.current = -Infinity }
      root.addEventListener('beforeinput', clear, { once: true })
      return () => {
        root.removeEventListener('beforeinput', clear)
        clear()
      }
    }
    if (root === null) return undefined
    // Still so where the composer has just been put away: the browser takes the keyboard from it only when it draws.
    isOwed.current = document.activeElement === root
    const conversation = root.closest(CONVERSATION)
    const isAnswering = (target: Element): boolean =>
      target.closest(DIALOG) !== null || (target.closest(REQUEST) !== null && conversation?.contains(target) === true)
    const onFocus = ({ target }: FocusEvent): void => {
      if (target === root) isOwed.current = true
      else if (target instanceof Element && !isAnswering(target)) isOwed.current = false
    }
    // A press beside every control moves no focus, and still says that the user works elsewhere now.
    const onPress = ({ target }: PointerEvent): void => {
      if (!(target instanceof Element) || target.closest(DIALOG) !== null) return
      if (conversation?.contains(target) !== true) isOwed.current = false
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('pointerdown', onPress, true)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('pointerdown', onPress, true)
    }
  }, [awaitsUser, root])
  return useCallback(() => performance.now() - backAt.current < REQUEST_HANDOVER_MS, [])
}

/**
 * Put the caret into the field of a request that is there to be filled in, once it takes an answer. It is left where
 * the user is typing: in a draft of this conversation, or anywhere else.
 * @param body - the element of the conversation, or null before it is there.
 * @param requestKey - the request shown, or undefined while none waits.
 * @param isHandover - whether the request takes no answer yet.
 * @param hasDraft - whether something is written in the composer.
 */
export function useRequestField(body: HTMLElement | null, requestKey: string | undefined, isHandover: boolean, hasDraft: boolean): void {
  const onAnswerable = useEffectEvent(() => {
    const field = body?.querySelector<HTMLElement>(`${REQUEST} [data-request-field]`)
    if (!field) return
    const active = document.activeElement
    const isInComposer = active !== null && body?.contains(active) === true && active.closest('[data-composer-input]') !== null
    // Out of sight its keys go nowhere, whatever is written there.
    const isComposerIdle = isInComposer && (!hasDraft || !active.checkVisibility())
    if (isKeyboardFree() || isComposerIdle) field.focus({ preventScroll: true })
  })
  useEffect(() => {
    if (requestKey !== undefined && !isHandover) onAnswerable()
  }, [body, requestKey, isHandover])
}
