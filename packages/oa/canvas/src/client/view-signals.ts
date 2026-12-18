/**
 * The per-component signals a body reads (0310 §2.2, scheme §3.3). They stay separate on purpose:
 * - `selected`: the card shows this tab;
 * - `visible`: selected, its card is one the canvas counts in view (`CardView.visible`: a pinned card on the screen,
 *   only the maximized card while one is, a card on a one-screen canvas where it is drawn), and the window is in front;
 * - `viewed`: selected, and its card is one the user is looking at (`CardView.seen`, 「正在看」) — for unread only;
 * - `focused`: the canvas's focused component is this one.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComponentId } from '../types.ts'
import type { CanvasModel, DrawnCard } from './canvas-model.ts'
import { derived, ValueSource } from './observable.ts'

/** The four signals of one component. */
export interface ComponentSignals {
  readonly selected: HostObservable<boolean>
  readonly visible: HostObservable<boolean>
  readonly viewed: HostObservable<boolean>
  readonly focused: HostObservable<boolean>
}

/**
 * Whether the window is in front: the page is visible and has focus. Follows the window until disposed.
 * @param target - the window.
 * @returns the observable and its disposer.
 */
export function windowForeground(target: Window): { readonly source: HostObservable<boolean>; readonly dispose: () => void } {
  const read = (): boolean => target.document.visibilityState === 'visible' && target.document.hasFocus()
  const source = new ValueSource(read())
  const update = (): void => { source.set(read()) }
  target.addEventListener('focus', update)
  target.addEventListener('blur', update)
  target.document.addEventListener('visibilitychange', update)
  return {
    source,
    dispose: () => {
      target.removeEventListener('focus', update)
      target.removeEventListener('blur', update)
      target.document.removeEventListener('visibilitychange', update)
    },
  }
}

function cardShowing(drawn: readonly DrawnCard[], componentId: ComponentId): DrawnCard | undefined {
  return drawn.find(card => card.selected === componentId)
}

/**
 * Build the signals of one component.
 * @param componentId - the component.
 * @param model - the canvas.
 * @param foreground - whether the window is in front.
 * @returns its signals.
 */
export function componentSignals(
  componentId: ComponentId, model: CanvasModel, foreground: HostObservable<boolean>,
): ComponentSignals {
  return {
    selected: derived([model.drawn], () => cardShowing(model.drawn.getSnapshot(), componentId) !== undefined),
    // The canvas's own count of what is in view, so a component and the canvas never disagree (审查 5.2).
    visible: derived([model.drawn, model.view.visible, foreground], () => {
      const card = cardShowing(model.drawn.getSnapshot(), componentId)
      return foreground.getSnapshot() && card !== undefined && model.view.visible.getSnapshot().has(card.record.id)
    }),
    viewed: derived([model.drawn, model.view.seen], () => {
      const card = cardShowing(model.drawn.getSnapshot(), componentId)
      return card !== undefined && model.view.seen.getSnapshot().has(card.record.id)
    }),
    focused: derived([model.focused], () => model.focused.getSnapshot()?.componentId === componentId),
  }
}
