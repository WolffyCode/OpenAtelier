/**
 * What a mounted body and a mounted create view receive (0310 §2.2): an observable occurrence context per mount,
 * turned into `useComponentInfo` and `useComponentCreate` by the slot hook factories. The keyboard focus request
 * lives in the canvas, so a body mounted after the request was made still receives it.
 * @module
 */
import type { HostObservable, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CanvasComponentInfo, ComponentCreateInfo, ComponentStartingInfo, FocusRequest, UseCanvasComponentInfo,
  UseComponentCreate, UseComponentStarting,
} from '../contract.ts'
import type { ComponentId, ComponentRecord } from '../types.ts'
import type { CanvasModel, Placeholder } from './canvas-model.ts'
import { derived, ValueSource } from './observable.ts'
import { useObserved } from './ui/use-observed.ts'
import type { ComponentSignals } from './view-signals.ts'

/** One mount of a body: its context and the end of its life. */
export interface BodyOccurrence {
  readonly source: HostObservable<CanvasComponentInfo>
  /** Abort the body's signal; called when the body unmounts. */
  dispose(): void
}

function reportFailure(error: unknown): void {
  console.error('canvas: a component update failed', error)
}

/**
 * Start one mount of a body.
 * @param record - the component as it was when the body mounted.
 * @param model - the canvas.
 * @param signals - the component's signals.
 * @returns the occurrence.
 */
export function bodyOccurrence(record: ComponentRecord, model: CanvasModel, signals: ComponentSignals): BodyOccurrence {
  const controller = new AbortController()
  const id: ComponentId = record.id
  let latest = record
  const actions: CanvasComponentInfo['actions'] = {
    setState: (next) => { model.setState(id, next).catch(reportFailure) },
    close: () => model.close(id),
    claimFocus: () => { model.focus({ cardId: latest.cardId, componentId: id }, false) },
    focusTaken: (seq) => { model.focusTaken(id, seq) },
  }
  // A body still mounted in the card its tab has just left (dragged out, merged into another card) answers no keyboard
  // request: the body the tab gets in its new card does, so the keyboard and the front do not go to the card left
  // behind. Requests stay in the canvas, so the new body still receives the one made before it mounted.
  const requests = model.focusRequestOf(id)
  const sameRequest = (left: FocusRequest, right: FocusRequest): boolean => left.seq === right.seq && left.taken === right.taken
  const focusRequest = derived([requests, model.drawn], () => {
    const request = requests.getSnapshot()
    const isInMountedCard = (model.component(id)?.cardId ?? record.cardId) === record.cardId
    return isInMountedCard ? request : { seq: request.taken, taken: request.taken }
  }, sameRequest)
  let info: CanvasComponentInfo | undefined
  const infoOf = (current: ComponentRecord): CanvasComponentInfo => {
    if (info !== undefined && current === latest) return info
    latest = current
    info = {
      component: {
        id,
        cardId: current.cardId,
        kind: current.kind,
        hostId: current.hostId,
        state: current.state,
        selected: signals.selected,
        visible: signals.visible,
        viewed: signals.viewed,
        focused: signals.focused,
        focusRequest,
        signal: controller.signal,
      },
      actions,
    }
    return info
  }
  // A closed component keeps its last context until its body unmounts.
  const source = derived([model.drawn], () => infoOf(model.component(id) ?? latest))
  return { source, dispose: () => { controller.abort() } }
}

/**
 * The context of a create view: its create context and the two ways to answer.
 * @param placeholder - the tab the view stands in.
 * @param model - the canvas.
 * @returns a constant observable; answering twice keeps the first answer.
 */
export function createOccurrence(placeholder: Placeholder, model: CanvasModel): HostObservable<ComponentCreateInfo> {
  return new ValueSource<ComponentCreateInfo>({
    context: model.createContextOf(placeholder),
    resolve: (state) => { placeholder.settle(state) },
    cancel: () => { placeholder.settle(undefined) },
  })
}

/**
 * The context of a starting view: the tab's create context and its keyboard requests.
 * @param placeholder - the tab being made.
 * @param model - the canvas.
 * @returns a constant observable.
 */
export function startingOccurrence(placeholder: Placeholder, model: CanvasModel): HostObservable<ComponentStartingInfo> {
  return new ValueSource<ComponentStartingInfo>({
    context: model.createContextOf(placeholder),
    focusRequest: model.focusRequestOf(placeholder.id),
    focusTaken: (seq) => { model.focusTaken(placeholder.id, seq) },
  })
}

/** Hook factory of `canvas.component.starting`: the starting context becomes `useComponentStarting`. */
export const componentStartingFactory: SlotHookFactory<'canvas.component.starting', UseComponentStarting> = (_standard, source) =>
  function useComponentStarting(): ComponentStartingInfo {
    return useObserved(source)
  }

/** Hook factory of `canvas.component.body`: the occurrence context becomes `useComponentInfo`. */
export const componentInfoFactory: SlotHookFactory<'canvas.component.body', UseCanvasComponentInfo> = (_standard, source) =>
  function useComponentInfo<K extends string = string>(): CanvasComponentInfo<K> {
    const info = useObserved(source)
    // The canvas dispatches each body by the kind recorded with it, so a body only ever sees the kind it registered;
    // this is the one narrowing from the canvas's `string` kind to the body's own kind (0310 §2.2).
    return info as CanvasComponentInfo<K>
  }

/** Hook factory of `canvas.component.create`: the create context becomes `useComponentCreate`. */
export const componentCreateFactory: SlotHookFactory<'canvas.component.create', UseComponentCreate> = (_standard, source) =>
  function useComponentCreate<K extends string = string>(): ComponentCreateInfo<K> {
    return useObserved<ComponentCreateInfo<K>>(source)
  }
