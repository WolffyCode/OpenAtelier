/**
 * The per-component signals a body reads (0310 §2.2, scheme §3.3). They stay separate on purpose:
 * - `selected`: the card shows this tab;
 * - `visible`: selected, some of the card is in the viewport, and the window is in front (1a has no maximized card
 *   that could cover it);
 * - `viewed`: selected, at least 30% of the card in the viewport, zoom at least 50%, window in front — for unread only;
 * - `focused`: the canvas's focused component is this one.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { READABLE_ZOOM, visibleShareOf } from '../layout/camera.ts'
import type { ComponentId } from '../types.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasModel, DrawnCard } from './canvas-model.ts'
import { derived, ValueSource } from './observable.ts'

/** Share of a card that must be in the viewport for it to count as looked at (spec 4-02). */
export const VIEWED_SHARE = 0.3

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
 * @param viewport - the window's camera and canvas area.
 * @param foreground - whether the window is in front.
 * @returns its signals.
 */
export function componentSignals(
  componentId: ComponentId, model: CanvasModel, viewport: CameraController, foreground: HostObservable<boolean>,
): ComponentSignals {
  const shareOf = (): number => {
    const card = cardShowing(model.drawn.getSnapshot(), componentId)
    if (card === undefined) return 0
    return visibleShareOf(viewport.camera.getSnapshot(), card.record, viewport.area.getSnapshot())
  }
  const onScreen = [model.drawn, viewport.camera, viewport.area, foreground]
  return {
    selected: derived([model.drawn], () => cardShowing(model.drawn.getSnapshot(), componentId) !== undefined),
    visible: derived(onScreen, () => foreground.getSnapshot() && shareOf() > 0),
    viewed: derived(onScreen, () => {
      const isReadable = viewport.camera.getSnapshot().zoom >= READABLE_ZOOM
      return foreground.getSnapshot() && isReadable && shareOf() >= VIEWED_SHARE
    }),
    focused: derived([model.focused], () => model.focused.getSnapshot()?.componentId === componentId),
  }
}
